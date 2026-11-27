/**
 * DreikanterCut 桌面端主进程（Electron）
 * - 内置本地 HTTP 服务器：ES Module / 插件加载 / Range 请求（视频拖动）
 * - 原生保存对话框：导出视频、工程文件
 * - 只加载本机资源，外部链接交给系统浏览器
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, session } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PRODUCT = 'DreikanterCut';
const VERSION = '1.1.0';

let mainWindow = null;
let server = null;
let port = 0;

/* -------------------------------------------------------------- 资源定位 ---- */

function resolveRoots() {
  const candidates = [
    { web: path.join(__dirname, 'app'), plugins: path.join(__dirname, 'plugins') },
    { web: path.join(__dirname, '..', '..', 'app'), plugins: path.join(__dirname, '..', '..', 'plugins') },
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c.web, 'index.html'))) return c;
  }
  throw new Error('找不到 app/index.html，安装包可能不完整');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

/* ------------------------------------------------------------- HTTP 服务 ---- */

function startServer(roots) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      try {
        let p = decodeURIComponent((req.url || '/').split('?')[0]);
        if (p === '/' || p === '') p = '/index.html';
        let base = roots.web;
        if (p.startsWith('/plugins/')) { base = roots.plugins; p = p.slice('/plugins'.length); }
        const full = path.normalize(path.join(base, p));
        if (!full.startsWith(base)) { res.writeHead(403).end('forbidden'); return; }
        let stat;
        try { stat = fs.statSync(full); } catch { res.writeHead(404).end('not found'); return; }
        if (stat.isDirectory()) { res.writeHead(302, { Location: p + '/index.html' }).end(); return; }
        const ext = path.extname(full).toLowerCase();
        const type = MIME[ext] || 'application/octet-stream';
        const range = req.headers.range;
        if (range && /^bytes=/.test(range)) {
          const [s, e] = range.replace('bytes=', '').split('-');
          const start = s ? parseInt(s, 10) : 0;
          const end = e ? parseInt(e, 10) : stat.size - 1;
          res.writeHead(206, {
            'Content-Type': type,
            'Content-Length': end - start + 1,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
          });
          fs.createReadStream(full, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(full).pipe(res);
      } catch (e) {
        res.writeHead(500).end(String(e));
      }
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      port = srv.address().port;
      resolve(srv);
    });
  });
}

/* --------------------------------------------------------------- 窗口状态 ---- */

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; }
}

function saveState(win) {
  try {
    if (!win || win.isDestroyed()) return;
    const b = win.getBounds();
    const maximized = win.isMaximized();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized }), 'utf8');
  } catch { }
}

/* --------------------------------------------------------------- 主窗口 ---- */

async function createWindow() {
  const roots = resolveRoots();
  server = await startServer(roots);

  const st = loadState();
  const win = new BrowserWindow({
    width: st?.width || 1440,
    height: st?.height || 900,
    x: st?.x,
    y: st?.y,
    minWidth: 940,
    minHeight: 600,
    backgroundColor: '#0d0e10',
    title: PRODUCT,
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  mainWindow = win;
  if (st?.maximized) win.maximize();

  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });

  win.on('close', () => saveState(win));

  // 只允许本地服务；外部链接用系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });

  await win.loadURL(`http://127.0.0.1:${port}/`);
}

/* ---------------------------------------------------------------- 菜单 ---- */

function buildMenu() {
  const send = (id) => () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.executeJavaScript(
        `window.__DKC && window.__DKC.app.runCommand(${JSON.stringify(id)})`,
        true,
      ).catch(() => { });
    }
  };
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '新建项目', accelerator: 'CmdOrCtrl+N', click: send('file.new') },
        { label: '打开工程…', accelerator: 'CmdOrCtrl+O', click: send('file.open') },
        { label: '保存工程', accelerator: 'CmdOrCtrl+S', click: send('file.save') },
        { type: 'separator' },
        { label: '导入媒体…', accelerator: 'CmdOrCtrl+I', click: send('file.import') },
        { label: '导出视频…', accelerator: 'CmdOrCtrl+E', click: send('file.export') },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', accelerator: 'CmdOrCtrl+Z', click: send('edit.undo') },
        { label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: send('edit.redo') },
        { type: 'separator' },
        { label: '命令面板…', accelerator: 'CmdOrCtrl+K', click: send('view.palette') },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '媒体区', accelerator: 'CmdOrCtrl+1', click: send('view.left') },
        { label: '检查器', accelerator: 'CmdOrCtrl+2', click: send('view.right') },
        { type: 'separator' },
        { role: 'reload', label: '重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { role: 'resetZoom', label: '重置缩放' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        { label: '关于 DreikanterCut', click: send('view.about') },
        { label: '键盘快捷键', click: send('view.shortcuts') },
        {
          label: '打开数据目录',
          click: () => shell.openPath(app.getPath('userData')),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------------------------------------------------------------- IPC ---- */

function registerIpc() {
  ipcMain.handle('dkc:save-file', async (event, payload = {}) => {
    const { data, filename = 'export.bin' } = payload;
    const ext = path.extname(filename).replace('.', '') || 'bin';
    const filters = {
      mp4: [{ name: 'MP4 视频', extensions: ['mp4'] }],
      webm: [{ name: 'WebM 视频', extensions: ['webm'] }],
      png: [{ name: 'PNG 图片', extensions: ['png'] }],
      wav: [{ name: 'WAV 音频', extensions: ['wav'] }],
      dkcut: [{ name: 'DreikanterCut 工程', extensions: ['dkcut'] }],
    }[ext] || [{ name: '所有文件', extensions: ['*'] }];
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '保存导出文件',
      defaultPath: path.join(app.getPath('videos'), filename),
      filters,
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(new Uint8Array(data));
    await fs.promises.writeFile(res.filePath, buf);
    return { path: res.filePath, size: buf.length };
  });

  ipcMain.handle('dkc:reveal', async (event, target) => {
    if (typeof target === 'string' && target) shell.showItemInFolder(target);
    return true;
  });

  ipcMain.handle('dkc:info', async () => ({
    version: VERSION,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
    userData: app.getPath('userData'),
    port,
  }));
}

/* ---------------------------------------------------------------- 启动 ---- */

app.setAppUserModelId('design.ansel.dreikantercut');
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      registerIpc();
      buildMenu();
      await createWindow();
    } catch (e) {
      dialog.showErrorBox('启动失败', String(e && e.stack || e));
      app.quit();
    }
  });
}

app.on('window-all-closed', () => {
  if (server) { try { server.close(); } catch { } }
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (mainWindow) saveState(mainWindow);
});

void session;
