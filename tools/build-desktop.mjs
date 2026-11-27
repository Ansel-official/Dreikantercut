/**
 * DreikanterCut — Windows 桌面版打包（Node 实现，UTF-8 安全）
 *   node tools/build-desktop.mjs [--no-zip] [--electron <dist>] [--rcedit <exe>]
 * 产物：
 *   dist/win-unpacked/DreikanterCut.exe
 *   dist/DreikanterCut-1.1.0-win-x64.zip
 */
import { cpSync, existsSync, mkdirSync, rmSync, renameSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DESKTOP = path.join(ROOT, 'platforms', 'desktop');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'win-unpacked');
const PRODUCT = 'DreikanterCut';
const VERSION = '1.1.0';

const argv = process.argv.slice(2);
const argOf = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : null;
};
const NO_ZIP = argv.includes('--no-zip');

const C = {
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[90m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
};
const step = (n, msg) => console.log(C.cyan(`[${n}]`) + ` ${msg}`);
const ok = (msg) => console.log(C.dim(`    ${msg}`));

/* ---------------------------------------------------------- 1. Electron ---- */

function findElectron() {
  const explicit = argOf('--electron') || process.env.DKC_ELECTRON_DIST;
  const candidates = [
    explicit,
    path.join(ROOT, 'node_modules', 'electron', 'dist'),
    path.join(path.dirname(ROOT), 'dreikanter-photo', 'node_modules', 'electron', 'dist'),
    path.join(process.env.LOCALAPPDATA || '', 'electron', 'Cache'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(path.join(c, 'electron.exe'))) return c;
  }
  return null;
}

const dist = findElectron();
if (!dist) {
  console.error(C.red('找不到 Electron 运行时（electron.exe）。'));
  console.error('  任选其一：');
  console.error('   1) 设置环境变量 DKC_ELECTRON_DIST=<electron\\dist 目录>');
  console.error('   2) 在工程根目录执行 npm i -D electron@33（需要网络）');
  console.error('   3) node tools/build-desktop.mjs --electron <dist 目录>');
  process.exit(2);
}
let electronVersion = 'unknown';
try {
  electronVersion = JSON.parse(readFileSync(path.join(path.dirname(dist), 'package.json'), 'utf8')).version;
} catch { }
step('1/7', `Electron 运行时：${dist}（v${electronVersion}）`);

/* -------------------------------------------------------------- 2. 复制 ---- */

if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
step('2/7', '复制运行时（约 270MB）');
cpSync(dist, OUT, { recursive: true });

const exe = path.join(OUT, `${PRODUCT}.exe`);
renameSync(path.join(OUT, 'electron.exe'), exe);
const defaultApp = path.join(OUT, 'resources', 'default_app.asar');
if (existsSync(defaultApp)) rmSync(defaultApp, { force: true });

/* -------------------------------------------------------------- 3. 组装 ---- */

step('3/7', '组装 resources/app');
const appDir = path.join(OUT, 'resources', 'app');
mkdirSync(appDir, { recursive: true });
for (const f of ['main.cjs', 'preload.cjs', 'package.json', 'icon.ico']) {
  const src = path.join(DESKTOP, f);
  if (existsSync(src)) cpSync(src, path.join(appDir, f));
}
cpSync(path.join(ROOT, 'app'), path.join(appDir, 'app'), { recursive: true });
cpSync(path.join(ROOT, 'plugins'), path.join(appDir, 'plugins'), { recursive: true });
for (const f of ['LICENSE', 'README.md', 'CHANGELOG.md']) {
  const src = path.join(ROOT, f);
  if (existsSync(src)) cpSync(src, path.join(appDir, f));
}
const sumSize = (dir) => {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += sumSize(p);
    else total += statSync(p).size;
  }
  return total;
};
ok(`resources/app = ${(sumSize(appDir) / 1048576).toFixed(1)} MB`);

/* ------------------------------------------------------------ 4. rcedit ---- */

step('4/7', 'rcedit 写入图标 / 版本信息');
function findRcedit() {
  const explicit = argOf('--rcedit') || process.env.DKC_RCEDIT;
  const candidates = [
    explicit,
    path.join(ROOT, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
    path.join(path.dirname(ROOT), 'dreikanter-photo', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}
const rcedit = findRcedit();
const ico = path.join(DESKTOP, 'icon.ico');
if (rcedit && existsSync(ico)) {
  const r = spawnSync(rcedit, [
    exe,
    '--set-icon', ico,
    '--set-file-version', `${VERSION}.0`,
    '--set-product-version', VERSION,
    '--set-version-string', 'ProductName', PRODUCT,
    '--set-version-string', 'FileDescription', 'DreikanterCut 非线性剪辑器',
    '--set-version-string', 'CompanyName', 'Ansel Design',
    '--set-version-string', 'LegalCopyright', 'Copyright 2026 Apsis severs, Ansel Design. MIT License.',
    '--set-version-string', 'OriginalFilename', `${PRODUCT}.exe`,
  ], { stdio: 'pipe' });
  if (r.status === 0) ok('图标与版本信息已写入');
  else console.log(C.yellow(`    rcedit 退出码 ${r.status}，已跳过`));
} else {
  console.log(C.yellow('    未找到 rcedit，跳过图标注入（exe 仍可用）'));
}

/* ------------------------------------------------------------ 5. 校验 ---- */

step('5/7', '清理与校验');
const junk = path.join(OUT, 'LICENSES.chromium.html');
if (existsSync(junk)) rmSync(junk, { force: true });
const chromiumLic = path.join(OUT, 'LICENSE.electron.txt');
if (existsSync(chromiumLic)) rmSync(chromiumLic, { force: true });
ok(`${PRODUCT}.exe 就绪（目录 ${(sumSize(OUT) / 1048576).toFixed(1)} MB）`);

/* -------------------------------------------------------------- 6. zip ---- */

step('6/7', NO_ZIP ? '跳过压缩' : '压缩 zip');
const zipPath = path.join(DIST, `${PRODUCT}-${VERSION}-win-x64.zip`);
if (!NO_ZIP) {
  if (existsSync(zipPath)) rmSync(zipPath, { force: true });
  const r = spawnSync('tar.exe', ['-a', '-c', '-f', zipPath, '-C', DIST, 'win-unpacked'], { stdio: 'pipe' });
  if (r.status === 0 && existsSync(zipPath)) {
    ok(`${zipPath}（${(statSync(zipPath).size / 1048576).toFixed(1)} MB）`);
  } else {
    console.log(C.yellow('    tar 打包失败，改用 Compress-Archive'));
    const ps = spawnSync('powershell', ['-NoProfile', '-Command',
      `Compress-Archive -Path '${OUT}' -DestinationPath '${zipPath}' -Force`], { stdio: 'inherit' });
    if (ps.status === 0) ok(`${zipPath}（${(statSync(zipPath).size / 1048576).toFixed(1)} MB）`);
    else console.log(C.red('    压缩失败'));
  }
}

/* -------------------------------------------------------------- 7. 完成 ---- */

step('7/7', '完成');
console.log(C.green(`可执行文件： ${exe}`));
if (!NO_ZIP && existsSync(zipPath)) console.log(C.green(`分发包：     ${zipPath}`));
writeFileSync(path.join(DIST, 'BUILD-INFO.txt'),
  `${PRODUCT} ${VERSION}\nElectron ${electronVersion}\nbuilt ${new Date().toISOString()}\n`, 'utf8');
