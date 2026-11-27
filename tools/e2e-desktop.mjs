/**
 * 桌面版冒烟测试。
 *   node tools/e2e-desktop.mjs                # 自行启动打包后的 exe（常规环境）
 *   node tools/e2e-desktop.mjs --port 9459    # 连接已启动的实例（受限环境用 WMI 启动后）
 *
 * 受限说明：某些沙箱/作业对象环境里 Chromium 无法创建子进程，
 * 需要用 tools/run-desktop-check.ps1 通过 WMI 在会话外启动，再 attach。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, waitFor, shot, sleep } from './cdp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(__dirname, '..');
const EXE = path.join(PROJECT, 'dist', 'win-unpacked', 'DreikanterCut.exe');
const SHOTS = path.join(PROJECT, 'shots');
mkdirSync(SHOTS, { recursive: true });

const argv = process.argv.slice(2);
const argOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const ATTACH_PORT = argOf('--port') ? Number(argOf('--port')) : null;
const PORT = ATTACH_PORT || 9455;

let proc = null;
let failures = 0;
const results = [];
const ok = (n, d = '') => { results.push({ name: n, ok: true, detail: d }); console.log(`  \x1b[32m✓\x1b[0m ${n}${d ? '  ' + d : ''}`); };
const bad = (n, d = '') => { failures++; results.push({ name: n, ok: false, detail: d }); console.log(`  \x1b[31m✗\x1b[0m ${n}${d ? '  ' + d : ''}`); };
async function check(name, fn) {
  try { const d = await fn(); ok(name, typeof d === 'string' ? d : ''); } catch (e) { bad(name, e.message || String(e)); }
}

async function findTarget() {
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const t = list.find((x) => x.type === 'page' && /127\.0\.0\.1/.test(x.url)) || list.find((x) => x.type === 'page');
      if (t?.webSocketDebuggerUrl) return t;
    } catch { }
    await sleep(200);
  }
  return null;
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const client = {
      ws,
      id: 0,
      pending: new Map(),
      handlers: new Map(),
      send(method, params = {}) {
        const id = ++client.id;
        ws.send(JSON.stringify({ id, method, params }));
        return new Promise((res, rej) => {
          client.pending.set(id, { res, rej });
          setTimeout(() => { if (client.pending.has(id)) { client.pending.delete(id); rej(new Error('CDP 超时 ' + method)); } }, 60000);
        });
      },
      on(ev, fn) { if (!client.handlers.has(ev)) client.handlers.set(ev, []); client.handlers.get(ev).push(fn); },
    };
    ws.addEventListener('open', () => resolve(client));
    ws.addEventListener('error', reject);
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && client.pending.has(msg.id)) {
        const { res, rej } = client.pending.get(msg.id);
        client.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
      } else if (msg.method) (client.handlers.get(msg.method) || []).forEach((f) => f(msg.params));
    });
  });
}

/* ------------------------------------------------------------- 启动窗口 ---- */

let target = null;
if (!ATTACH_PORT) {
  if (!existsSync(EXE)) {
    console.error(`未找到 ${EXE}\n请先运行 node tools/build-desktop.mjs`);
    process.exit(2);
  }
  console.log(`启动 ${EXE}`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  proc = spawn(EXE, [`--remote-debugging-port=${PORT}`, '--no-sandbox', '--disable-crash-reporter'], {
    env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false,
  });
  target = await findTarget();
} else {
  console.log(`连接已运行实例 :${PORT}`);
  target = await findTarget();
}

if (!target) {
  console.error('\x1b[31m无法连接桌面端调试端口\x1b[0m');
  try { proc?.kill(); } catch { }
  process.exit(3);
}

const page = await connect(target.webSocketDebuggerUrl);
await page.send('Page.enable');
await page.send('Runtime.enable');

console.log('\n== 桌面端检查 ==');

await check('窗口加载应用', async () => {
  await waitFor(page, 'window.__DKC_READY === true', { timeout: 40000 });
  const title = await evaluate(page, 'return document.title;');
  return title;
});

await check('预加载桥注入 window.dkc', async () => {
  const r = await evaluate(page, 'const v = await window.dkc.info(); return JSON.stringify({ electron: window.dkc.isElectron, platform: window.dkc.platform, v });');
  const j = JSON.parse(r);
  if (!j.electron) throw new Error('window.dkc 未注入');
  return `Electron ${j.v.electron} · Chromium ${j.v.chrome} · 内置端口 ${j.v.port}`;
});

await check('WebCodecs 可用（桌面端导出前提）', async () => {
  const r = await evaluate(page, `
    const a = await VideoEncoder.isConfigSupported({codec:'avc1.42001f', width:1280, height:720, bitrate:4e6, framerate:30});
    const b = typeof AudioEncoder !== 'undefined' ? await AudioEncoder.isConfigSupported({codec:'mp4a.40.2', sampleRate:48000, numberOfChannels:2, bitrate:192000}) : {supported:false};
    return JSON.stringify({ h264: !!a.supported, aac: !!b.supported });`);
  const j = JSON.parse(r);
  if (!j.h264) throw new Error('H.264 编码不可用');
  return `H.264 可用 · AAC ${j.aac ? '可用' : '不可用'}`;
});

await shot(page, path.join(SHOTS, 'desktop-01-empty.png'));

await check('合成演示时间线', async () => {
  const info = await evaluate(page, 'const i = await window.dkc.info(); return JSON.stringify(i);');
  const j = JSON.parse(info);
  await page.send('Page.navigate', { url: `http://127.0.0.1:${j.port}/?test=1` });
  await waitFor(page, 'window.__DKC_TEST_READY === true', { timeout: 30000 });
  const r = await evaluate(page, 'const d = await window.__DKC_TEST.buildDemo(); return String(d.clips);');
  return `${r} 个片段`;
});
await sleep(1800);
await shot(page, path.join(SHOTS, 'desktop-02-timeline.png'));

await check('桌面端导出 MP4 并回读校验', async () => {
  const r = await evaluate(page, `
    const { exportVideo, verifyMediaBlob } = await import('/src/core/export.js');
    const d = window.__DKC;
    const res = await exportVideo({
      project: d.store.project, pool: d.pool, compositor: d.app.ui.viewer.comp,
      settings: { width: 960, height: 540, fps: 24, bitrateMbps: 6, audio: true, range: { start: 0, end: 2 }, filename: 'desktop-test.mp4' },
      onProgress: () => {},
    });
    const v = await verifyMediaBlob(res.blob);
    return JSON.stringify({ size: res.blob.size, info: v });`);
  const j = JSON.parse(r);
  if (!j.info.ok) throw new Error('回读失败：' + j.info.error);
  writeFileSync(path.join(SHOTS, 'desktop-export-size.txt'), String(j.size), 'utf8');
  return `${(j.size / 1024).toFixed(0)} KB · ${j.info.width}×${j.info.height} · ${j.info.duration.toFixed(2)}s`;
});

await check('插件在打包环境加载', async () => {
  const r = await evaluate(page, 'return JSON.stringify(Array.from(window.__DKC.plugins.loaded.keys()));');
  const arr = JSON.parse(r);
  if (!arr.length) throw new Error('没有插件被加载');
  return arr.join(', ');
});

console.log('\n=== 结果 ===');
console.log(`通过 ${results.filter((r) => r.ok).length} / ${results.length}`);
if (failures) console.log(`\x1b[31m失败 ${failures} 项\x1b[0m`); else console.log('\x1b[32m全部通过\x1b[0m');
writeFileSync(path.join(SHOTS, 'desktop-report.json'), JSON.stringify({ results, failures, at: new Date().toISOString() }, null, 2), 'utf8');
try { page.ws.close(); } catch { }
try { proc?.kill(); } catch { }
await sleep(300);
process.exit(failures ? 1 : 0);
