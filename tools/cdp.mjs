/**
 * 极简 CDP 客户端：用系统 Edge 的无头模式跑界面自检并截图。
 * 仅用于开发验证，不参与打包。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  process.env.CHROME_PATH,
].filter(Boolean);

export function findBrowser() {
  for (const p of EDGE_CANDIDATES) {
    try { if (existsSync(p)) return p; } catch { }
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ port = 9333, width = 1680, height = 1000, url = 'about:blank', headless = true } = {}) {
  const bin = findBrowser();
  if (!bin) throw new Error('找不到 Edge/Chrome 可执行文件');
  const profile = mkdtempSync(path.join(tmpdir(), 'dkc-profile-'));
  const args = [
    headless ? '--headless=new' : '--new-window',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,MediaRouter',
    '--autoplay-policy=no-user-gesture-required',
    '--force-device-scale-factor=1',
    '--hide-scrollbars',
    '--mute-audio',
    'about:blank',
  ];
  const proc = spawn(bin, args, { stdio: 'ignore', detached: false });
  let wsUrl = null;
  for (let i = 0; i < 120; i++) {
    await sleep(150);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      const j = await r.json();
      if (j.webSocketDebuggerUrl) { wsUrl = j.webSocketDebuggerUrl; break; }
    } catch { }
  }
  if (!wsUrl) { try { proc.kill(); } catch { } throw new Error('浏览器调试端口未就绪'); }

  const browser = await connect(wsUrl);

  // 新建标签
  let target = null;
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
    target = await r.json();
  } catch (e) {
    const r = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`);
    target = await r.json();
  }
  if (!target?.webSocketDebuggerUrl) throw new Error('无法创建标签页');
  const page = await connect(target.webSocketDebuggerUrl);
  page.targetId = target.id;
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Log.enable');

  const logs = [];
  page.on('Runtime.consoleAPICalled', (p) => {
    logs.push({ type: p.type, text: (p.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ') });
  });
  page.on('Runtime.exceptionThrown', (p) => {
    logs.push({ type: 'exception', text: p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'unknown' });
  });
  page.on('Log.entryAdded', (p) => {
    if (p.entry.level === 'error') logs.push({ type: 'log-error', text: `${p.entry.text} ${p.entry.url || ''}` });
  });

  const close = async () => {
    try { await browser.send('Browser.close'); } catch { }
    try { page.ws.close(); } catch { }
    try { browser.ws.close(); } catch { }
    await sleep(300);
    try { proc.kill(); } catch { }
  };

  return { proc, page, browser, logs, close, port, profile };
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
          setTimeout(() => {
            if (client.pending.has(id)) { client.pending.delete(id); rej(new Error(`CDP 超时：${method}`)); }
          }, 60000);
        });
      },
      on(ev, fn) {
        if (!client.handlers.has(ev)) client.handlers.set(ev, []);
        client.handlers.get(ev).push(fn);
      },
      emit(ev, p) { (client.handlers.get(ev) || []).forEach((f) => f(p)); },
    };
    ws.addEventListener('open', () => resolve(client));
    ws.addEventListener('error', (e) => reject(e));
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && client.pending.has(msg.id)) {
        const { res, rej } = client.pending.get(msg.id);
        client.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      } else if (msg.method) {
        client.emit(msg.method, msg.params);
      }
    });
  });
}

export async function evaluate(page, expression, { awaitPromise = true } = {}) {
  const r = await page.send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise,
    returnByValue: true,
    userGesture: true,
    allowUnsafeEvalBlockedByCSP: true,
  });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  }
  return r.result?.value;
}

export async function waitFor(page, expr, { timeout = 15000, interval = 120 } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      const v = await evaluate(page, `return !!(${expr});`);
      if (v) return true;
    } catch { }
    await sleep(interval);
  }
  throw new Error('等待超时：' + expr);
}

export async function shot(page, file, { fullPage = false } = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  const r = await page.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: fullPage,
    fromSurface: true,
  });
  writeFileSync(file, Buffer.from(r.data, 'base64'));
  return file;
}

export { sleep };
