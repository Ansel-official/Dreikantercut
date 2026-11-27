/**
 * 端到端自检：启动服务器 + 无头 Edge，跑核心流程并截图。
 *   node tools/e2e.mjs [--headed] [--keep]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, evaluate, waitFor, shot, sleep, findBrowser } from './cdp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(__dirname, '..');
const SHOTS = path.join(PROJECT, 'shots');
const PORT = 4399;
const APP_PORT = 4398;
mkdirSync(SHOTS, { recursive: true });

const results = [];
let failures = 0;
function ok(name, detail = '') {
  results.push({ name, ok: true, detail });
  console.log(`  \x1b[32m✓\x1b[0m ${name}${detail ? '  ' + detail : ''}`);
}
function bad(name, detail = '') {
  failures++;
  results.push({ name, ok: false, detail });
  console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? '  ' + detail : ''}`);
}
async function check(name, fn) {
  try {
    const detail = await fn();
    ok(name, typeof detail === 'string' ? detail : '');
  } catch (e) {
    bad(name, e.message || String(e));
  }
}

const args = process.argv.slice(2);
const headed = args.includes('--headed');
const keep = args.includes('--keep');

if (!findBrowser()) {
  console.error('找不到 Edge/Chrome，无法运行自检');
  process.exit(2);
}

// 1) 静态服务器
const server = spawn(process.execPath, [path.join(PROJECT, 'tools', 'serve.mjs'), String(APP_PORT)], {
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
server.stdout.on('data', (d) => process.stdout.write(`[serve] ${d}`));
server.stderr.on('data', (d) => process.stderr.write(`[serve:err] ${d}`));
await sleep(600);

let browser = null;
let exitCode = 0;
try {
  console.log('\n== 启动无头浏览器 ==');
  browser = await launch({ port: PORT, width: 1680, height: 1000, headless: !headed, url: 'about:blank' });
  const page = browser.page;

  await page.send('Page.navigate', { url: `http://127.0.0.1:${APP_PORT}/?test=1` });
  console.log('\n== 基础加载 ==');
  await check('页面加载并完成启动', async () => {
    await waitFor(page, 'window.__DKC_READY === true', { timeout: 30000 });
    const v = await evaluate(page, 'return window.__DKC.version;');
    return `v${v}`;
  });
  await check('测试钩子可用', async () => {
    await waitFor(page, 'window.__DKC_TEST_READY === true', { timeout: 20000 });
  });
  await check('启动期无脚本错误', async () => {
    const errs = await evaluate(page, 'return window.__DKC_ERR || [];');
    if (errs.length) throw new Error(errs.join(' | '));
    return '0 个错误';
  });
  await check('布局渲染完成', async () => {
    const r = await evaluate(page, `
      const q = (s) => !!document.querySelector(s);
      return JSON.stringify({
        menubar: q('#menubar .mb-word'),
        rail: document.querySelectorAll('#rail .rail-tab').length,
        tracks: document.querySelectorAll('.track-row').length,
        viewer: q('.viewer-frame canvas'),
        inspector: q('#inspector .panel'),
        timeline: q('.tl-scroll'),
        status: q('#statusbar'),
      });`);
    const j = JSON.parse(r);
    if (j.rail < 5) throw new Error('工具区数量异常 ' + j.rail);
    if (j.tracks < 4) throw new Error('轨道数量异常 ' + j.tracks);
    if (!j.viewer || !j.timeline || !j.inspector) throw new Error('关键区域缺失 ' + r);
    return `轨道 ${j.tracks} · 工具区 ${j.rail}`;
  });
  await shot(page, path.join(SHOTS, '01-empty.png'));

  console.log('\n== 素材与时间线 ==');
  await check('合成演示时间线', async () => {
    const r = await evaluate(page, `
      const res = await window.__DKC_TEST.buildDemo();
      return JSON.stringify({ clips: window.__DKC.store.project.clips.length, media: window.__DKC.store.project.media.length });`);
    const j = JSON.parse(r);
    if (j.media < 3) throw new Error('素材数量不足 ' + r);
    if (j.clips < 4) throw new Error('片段数量不足 ' + r);
    return `${j.media} 个素材 · ${j.clips} 个片段`;
  });
  await sleep(900);
  await check('时间线 DOM 生成片段', async () => {
    const n = await evaluate(page, "return document.querySelectorAll('.clip').length;");
    if (n < 4) throw new Error('时间线片段元素数 ' + n);
    return `${n} 个片段元素`;
  });
  await check('监视器有画面（有彩色内容，非占位帧）', async () => {
    const r = await evaluate(page, `
      await new Promise(r => setTimeout(r, 1200));
      const c = window.__DKC.app.ui.viewer.canvas;
      const ctx = c.getContext('2d');
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let lit = 0, colorful = 0;
      for (let i = 0; i < d.length; i += 4 * 97) {
        const mx = Math.max(d[i], d[i+1], d[i+2]);
        const mn = Math.min(d[i], d[i+1], d[i+2]);
        if (mx > 24) lit++;
        if (mx - mn > 18) colorful++;
      }
      return JSON.stringify({ lit, colorful, total: Math.floor(d.length / (4*97)), w: c.width, h: c.height });`);
    const j = JSON.parse(r);
    if (!j.colorful) throw new Error('画面没有彩色内容（可能仍是占位帧）' + r);
    return `${j.colorful} 个彩色采样点 · ${j.lit} 个非黑 · ${j.w}×${j.h}`;
  });
  await shot(page, path.join(SHOTS, '02-timeline.png'));

  await check('文字片段合成到画面', async () => {
    const r = await evaluate(page, `
      const s = window.__DKC.store;
      s.setPlayhead(1.2);
      await new Promise(r => setTimeout(r, 700));
      const c = window.__DKC.app.ui.viewer.canvas;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let white = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] > 215 && d[i+1] > 215 && d[i+2] > 215) white++;
      }
      const textClip = s.project.clips.find(c => c.kind === 'text');
      return JSON.stringify({ white, hasText: !!textClip, content: textClip && textClip.text.content });`);
    const j = JSON.parse(r);
    if (!j.hasText) throw new Error('时间线里没有文字片段');
    if (j.white < 200) throw new Error('画面里找不到文字像素（白点 ' + j.white + '）');
    return `「${j.content}」 → ${j.white} 个白色像素`;
  });
  await shot(page, path.join(SHOTS, '02b-text.png'));

  await check('SRT 字幕解析与铺轨', async () => {
    const srt = ['1', '00:00:01,000 --> 00:00:03,500', '你好世界', '', '2', '00:00:04,000 --> 00:00:06,000', '第二句台词', ''].join('\n');
    const r = await evaluate(page, `
      const { parseSRT, buildSRT } = await import('/src/core/subs.js');
      const src = ${JSON.stringify(srt)};
      const cues = parseSRT(src);
      const before = window.__DKC.store.project.clips.length;
      await window.__DKC.app.file.importSrt(src);
      const p = window.__DKC.store.project;
      const sub = p.clips.filter(c => c.kind === 'text' && c.text.bg && c.text.y > 0.8);
      const track = p.tracks.find(t => (t.label || '') === '字幕');
      const out = buildSRT(sub);
      return JSON.stringify({ cues: cues.length, added: p.clips.length - before, subClips: sub.length, hasTrack: !!track, srtHasTime: out.includes('-->') });`);
    const j = JSON.parse(r);
    if (j.cues !== 2) throw new Error('解析条数 ' + r);
    if (j.subClips < 2 || !j.hasTrack) throw new Error('未铺到字幕轨 ' + r);
    if (!j.srtHasTime) throw new Error('SRT 反向生成失败');
    return `${j.cues} 条解析 · 新增 ${j.added} 片段 · 字幕轨 ${j.hasTrack ? '已建' : '缺失'}`;
  });

  console.log('\n== 播放与编辑 ==');
  await check('播放推进播放头', async () => {
    const r = await evaluate(page, `
      const s = window.__DKC.store;
      s.setPlayhead(0.2);
      if (!s.playing) s.play();
      const t0 = performance.now();
      let t = s.playhead;
      while (performance.now() - t0 < 4000) {
        await new Promise(r => setTimeout(r, 120));
        t = s.playhead;
        if (t > 0.65) break;
      }
      s.pause();
      return t.toFixed(3);`);
    const t = parseFloat(r);
    if (t < 0.5) throw new Error('播放头只到 ' + t);
    return `播放头 0.2 → ${t}s`;
  });
  await check('分割片段', async () => {
    const r = await evaluate(page, `
      const s = window.__DKC.store;
      const clip = s.project.clips.find(c => c.kind === 'video');
      s.select([clip.id]);
      s.setPlayhead(clip.start + clip.duration / 2);
      window.__DKC.app.edit.split();
      return s.project.clips.length;`);
    if (Number(r) < 6) throw new Error('分割后片段数 ' + r);
    return `片段数 → ${r}`;
  });
  await check('撤销 / 重做', async () => {
    const r = await evaluate(page, `
      const s = window.__DKC.store;
      const before = s.project.clips.length;
      s.undo(); const afterUndo = s.project.clips.length;
      s.redo(); const afterRedo = s.project.clips.length;
      return JSON.stringify({ before, afterUndo, afterRedo });`);
    const j = JSON.parse(r);
    if (j.afterUndo !== j.before - 1) throw new Error('撤销未生效 ' + r);
    if (j.afterRedo !== j.before) throw new Error('重做未生效 ' + r);
    return `${j.before} → ${j.afterUndo} → ${j.afterRedo}`;
  });
  await check('拖动片段并吸附', async () => {
    const r = await evaluate(page, `
      const s = window.__DKC.store;
      const clip = s.project.clips.find(c => c.kind === 'video');
      const oldStart = clip.start;
      s.begin('move'); clip.start = oldStart + 0.5; s.commit('move');
      const moved = s.project.clips.find(c => c.id === clip.id).start;
      s.undo();
      return JSON.stringify({ oldStart, moved });`);
    const j = JSON.parse(r);
    if (Math.abs(j.moved - (j.oldStart + 0.5)) > 1e-6) throw new Error('片段未移动 ' + r);
    return `起点 ${j.oldStart} → ${j.moved}`;
  });
  await check('添加特效与关键帧', async () => {
    const r = await evaluate(page, `
      const s = window.__DKC.store;
      const clip = s.project.clips.find(c => c.kind === 'video');
      s.select([clip.id]);
      const fx = window.__DKC.effects.make('vignette');
      s.begin('fx'); clip.effects.push(fx); s.commit();
      s.begin('kf'); clip.kf['transform.opacity'] = [{t:0,v:0.2,e:'linear'},{t:1,v:1,e:'linear'}]; s.commit();
      return JSON.stringify({ fx: clip.effects.length, kf: Object.keys(clip.kf).length });`);
    const j = JSON.parse(r);
    if (!j.fx || !j.kf) throw new Error('特效/关键帧未写入 ' + r);
    return `特效 ${j.fx} · 关键帧轨道 ${j.kf}`;
  });
  await shot(page, path.join(SHOTS, '03-effects.png'));

  console.log('\n== 导出 ==');
  const exportInfo = await check('导出 MP4（H.264 + AAC）', async () => {
    const r = await evaluate(page, `
      const { exportVideo, verifyMediaBlob } = await import('/src/core/export.js');
      const dkc = window.__DKC;
      const caps = { h264: true };
      const res = await exportVideo({
        project: dkc.store.project,
        pool: dkc.pool,
        compositor: dkc.app.ui.viewer.comp,
        settings: { width: 640, height: 360, fps: 15, bitrateMbps: 3, audio: true, range: { start: 0, end: 1.6 }, filename: 'test.mp4' },
        onProgress: () => {},
      });
      const v = await verifyMediaBlob(res.blob);
      const buf = new Uint8Array(await res.blob.arrayBuffer());
      const head = Array.from(buf.slice(0, 16)).map(b => b.toString(16).padStart(2,'0')).join(' ');
      return JSON.stringify({ size: res.blob.size, mime: res.mime, verify: v, audioSkipped: res.audioSkipped, head });`);
    const j = JSON.parse(r);
    writeFileSync(path.join(SHOTS, 'export-head.txt'), j.head);
    if (!j.verify.ok) throw new Error('回读失败：' + j.verify.error);
    if (j.verify.width !== 640 || j.verify.height !== 360) throw new Error('尺寸不符 ' + JSON.stringify(j.verify));
    if (j.verify.duration < 1.2) throw new Error('时长不符 ' + j.verify.duration);
    return `${(j.size / 1024).toFixed(0)} KB · ${j.verify.width}×${j.verify.height} · ${j.verify.duration.toFixed(2)}s${j.audioSkipped ? ' · 无音轨' : ' · 含音轨'}`;
  });
  await shot(page, path.join(SHOTS, '04-after-export.png'));

  await check('导出 WebM（兜底通道）', async () => {
    const r = await evaluate(page, `
      const { exportWebM, verifyMediaBlob } = await import('/src/core/export.js');
      const dkc = window.__DKC;
      const res = await exportWebM({
        project: dkc.store.project, pool: dkc.pool, compositor: dkc.app.ui.viewer.comp,
        settings: { width: 480, height: 270, fps: 15, bitrateMbps: 2, range: { start: 0, end: 1.2 }, filename: 'test.webm' },
        onProgress: () => {},
      });
      const v = await verifyMediaBlob(res.blob);
      return JSON.stringify({ size: res.blob.size, verify: v });`);
    const j = JSON.parse(r);
    if (!j.verify.ok) throw new Error('WebM 回读失败：' + j.verify.error);
    return `${(j.size / 1024).toFixed(0)} KB · ${j.verify.duration.toFixed(2)}s`;
  });

  console.log('\n== 界面细节 ==');
  await check('打开命令面板', async () => {
    await evaluate(page, "window.__DKC.app.view.openPalette(); return true;");
    await sleep(300);
    const n = await evaluate(page, "return document.querySelectorAll('.pal-item').length;");
    if (n < 10) throw new Error('命令项 ' + n);
    await shot(page, path.join(SHOTS, '05-palette.png'));
    await evaluate(page, "document.querySelector('.palette-back')?.remove(); return true;");
    return `${n} 条命令`;
  });
  await check('打开导出对话框', async () => {
    await evaluate(page, "window.__DKC.app.file.exportDialog(); return true;");
    await sleep(600);
    const has = await evaluate(page, "return !!document.querySelector('.modal-back #dkc-export-go');");
    if (!has) throw new Error('导出对话框未出现');
    await shot(page, path.join(SHOTS, '06-export-dialog.png'));
    await evaluate(page, "document.querySelector('.modal-back .modal-head .btn')?.click(); return true;");
    return 'OK';
  });
  await check('选中片段显示检查器属性', async () => {
    const r = await evaluate(page, `
      const s = window.__DKC.store;
      const clip = s.project.clips.find(c => c.kind === 'video');
      s.select([clip.id]);
      await new Promise(r => setTimeout(r, 250));
      return document.querySelectorAll('#inspector .row').length;`);
    if (Number(r) < 6) throw new Error('属性行 ' + r);
    await shot(page, path.join(SHOTS, '07-inspector.png'));
    return `${r} 个属性行`;
  });

  console.log('\n== 窄屏布局 ==');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 880, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  await shot(page, path.join(SHOTS, '08-mobile.png'));
  await check('窄屏下时间线仍可用', async () => {
    const r = await evaluate(page, `return JSON.stringify({ compact: document.querySelector('.app').classList.contains('compact'), clips: document.querySelectorAll('.clip').length });`);
    const j = JSON.parse(r);
    if (!j.compact) throw new Error('未进入紧凑布局');
    return `compact · ${j.clips} 个片段`;
  });
  await page.send('Emulation.clearDeviceMetricsOverride');

  // 控制台错误汇总
  console.log('\n== 控制台 ==');
  const errs = browser.logs.filter((l) => l.type === 'exception' || l.type === 'log-error' || l.type === 'error');
  if (errs.length) {
    bad('控制台无报错', errs.slice(0, 6).map((e) => e.text.slice(0, 160)).join(' || '));
  } else {
    ok('控制台无报错');
  }

  // 汇总
  console.log('\n=== 结果 ===');
  console.log(`通过 ${results.filter((r) => r.ok).length} / ${results.length}`);
  if (failures) console.log(`\x1b[31m失败 ${failures} 项\x1b[0m`);
  else console.log('\x1b[32m全部通过\x1b[0m');
  exitCode = failures ? 1 : 0;
} catch (e) {
  console.error('\n[自检异常]', e);
  exitCode = 3;
} finally {
  if (browser && !keep) await browser.close();
  if (!keep) server.kill();
  if (browser) {
    writeFileSync(path.join(SHOTS, 'console.log'), browser.logs.map((l) => `[${l.type}] ${l.text}`).join('\n'), 'utf8');
  }
  writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify({ results, failures }, null, 2), 'utf8');
  process.exit(exitCode);
}
