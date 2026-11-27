/**
 * DreikanterCut — Android APK 打包（aapt2 + javac + d8 + zipalign + apksigner）
 *   node tools/build-android.mjs [--jdk <dir>] [--sdk <dir>] [--bt 34.0.0]
 *
 * 依赖：JDK 17、Android SDK（build-tools 34.0.0 + platforms/android-34）
 * 产物：dist/DreikanterCut-1.0.0-android.apk
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, rmSync, readFileSync, readdirSync, statSync, writeFileSync, copyFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const AND = path.join(ROOT, 'platforms', 'android');
const BUILD = path.join(AND, 'build');
const DIST = path.join(ROOT, 'dist');
const VERSION = '1.0.0';
const VERSION_CODE = 100;
const PKG = 'design.ansel.dreikantercut';

const argv = process.argv.slice(2);
const argOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const JDK = argOf('--jdk') || process.env.DKC_JDK || 'E:\\toolchain\\jdk-17';
const SDK = argOf('--sdk') || process.env.DKC_SDK || 'E:\\toolchain\\android-sdk';
const BT_VER = argOf('--bt') || '34.0.0';
const PLATFORM = argOf('--platform') || 'android-34';

const C = {
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  dim: (s) => `\x1b[90m${s}\x1b[0m`,
};
const step = (n, msg) => console.log(C.cyan(`[${n}/9]`) + ' ' + msg);
const ok = (m) => console.log(C.dim('    ' + m));

const BT = path.join(SDK, 'build-tools', BT_VER);
const ANDROID_JAR = path.join(SDK, 'platforms', PLATFORM, 'android.jar');
const JAVA_HOME = JDK;
const PATH_WITH_JDK = `${path.join(JDK, 'bin')};${process.env.PATH}`;

function need(p, label) {
  if (!existsSync(p)) {
    console.error(C.red(`缺少 ${label}：${p}`));
    process.exit(2);
  }
}

need(path.join(JDK, 'bin', 'javac.exe'), 'JDK javac');
need(path.join(BT, 'aapt2.exe'), 'aapt2');
need(path.join(BT, 'zipalign.exe'), 'zipalign');
need(ANDROID_JAR, 'android.jar');

const q = (s) => (/[\s"]/.test(s) ? `"${String(s).replace(/"/g, '\\"')}"` : s);

function run(cmd, args, { cwd = ROOT, allowFail = false } = {}) {
  // Windows 下 .bat 必须经由 cmd.exe（Node 18+ 安全策略禁止直接 spawn）
  const isBatch = /\.(bat|cmd)$/i.test(cmd);
  const comspec = process.env.COMSPEC || 'C:\\Windows\\System32\\cmd.exe';
  const finalCmd = isBatch ? comspec : cmd;
  const finalArgs = isBatch
    ? ['/d', '/s', '/c', `"${[cmd, ...args].map(q).join(' ')}"`]
    : args;
  const r = spawnSync(finalCmd, finalArgs, {
    cwd,
    env: { ...process.env, JAVA_HOME, PATH: PATH_WITH_JDK },
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024,
    windowsVerbatimArguments: isBatch,
  });
  const out = `${r.stdout ? r.stdout.toString('utf8') : ''}${r.stderr ? r.stderr.toString('utf8') : ''}`;
  if (r.status !== 0) {
    if (allowFail) return { ok: false, out, status: r.status };
    console.error(C.red(`命令失败（${r.status}）：${path.basename(cmd)} ${args.slice(0, 6).join(' ')}`));
    console.error(out.slice(0, 4000));
    process.exit(3);
  }
  return { ok: true, out, status: 0 };
}

function walk(dir, filter, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, filter, out);
    else if (filter(p)) out.push(p);
  }
  return out;
}

/* ------------------------------------------------------------ 1. 清理 ---- */

step('1', '清理构建目录');
if (existsSync(BUILD)) rmSync(BUILD, { recursive: true, force: true });
mkdirSync(path.join(BUILD, 'gen'), { recursive: true });
mkdirSync(path.join(BUILD, 'classes'), { recursive: true });
mkdirSync(path.join(BUILD, 'dex'), { recursive: true });

/* ------------------------------------------------------ 2. 同步 Web 资源 ---- */

step('2', '同步 app / plugins 到 assets/www');
const assetsRoot = path.join(BUILD, 'assets');
const www = path.join(assetsRoot, 'www');
mkdirSync(www, { recursive: true });
cpSync(path.join(ROOT, 'app'), www, { recursive: true });
cpSync(path.join(ROOT, 'plugins'), path.join(www, 'plugins'), { recursive: true });
const assetCount = walk(www, () => true).length;
ok(`${assetCount} 个文件`);

/* --------------------------------------------------------- 3. aapt2 compile ---- */

step('3', 'aapt2 compile 资源');
const resZip = path.join(BUILD, 'res.zip');
run(path.join(BT, 'aapt2.exe'), ['compile', '--dir', path.join(AND, 'res'), '-o', resZip]);
ok('res.zip');

/* ----------------------------------------------------------- 4. aapt2 link ---- */

step('4', 'aapt2 link（生成 R.java 与 base.apk）');
const baseApk = path.join(BUILD, 'base.apk');
run(path.join(BT, 'aapt2.exe'), [
  'link', '-o', baseApk,
  '-I', ANDROID_JAR,
  '--version-code', String(VERSION_CODE),
  '--version-name', VERSION,
  '--manifest', path.join(AND, 'AndroidManifest.xml'),
  '-A', assetsRoot,
  '--java', path.join(BUILD, 'gen'),
  '--auto-add-overlay',
  resZip,
]);
ok('base.apk');

/* ---------------------------------------------------------------- 5. javac ---- */

step('5', 'javac 编译 Java 源码');
const javaFiles = [
  ...walk(path.join(AND, 'src'), (p) => p.endsWith('.java')),
  ...walk(path.join(BUILD, 'gen'), (p) => p.endsWith('.java')),
];
const javacArgs = [
  '-source', '8', '-target', '8',
  '-bootclasspath', ANDROID_JAR,
  '-encoding', 'UTF-8',
  '-nowarn',
  '-d', path.join(BUILD, 'classes'),
  ...javaFiles,
];
const jc = run(path.join(JDK, 'bin', 'javac.exe'), javacArgs, { allowFail: true });
const classFiles = walk(path.join(BUILD, 'classes'), (p) => p.endsWith('.class'));
if (!classFiles.length) {
  console.error(C.red('javac 没有产出 class'));
  console.error(jc.out.slice(0, 3000));
  process.exit(3);
}
ok(`${classFiles.length} 个 class`);

/* ------------------------------------------------------------------ 6. d8 ---- */

step('6', 'd8 转换 dex');
run(path.join(BT, 'd8.bat'), [
  '--lib', ANDROID_JAR,
  '--min-api', '24',
  '--output', path.join(BUILD, 'dex'),
  ...classFiles,
]);
const dex = path.join(BUILD, 'dex', 'classes.dex');
if (!existsSync(dex)) { console.error(C.red('d8 没有产出 classes.dex')); process.exit(3); }
ok(`classes.dex ${(statSync(dex).size / 1024).toFixed(0)} KB`);

/* ------------------------------------------------------- 7. 重打包 + 对齐 ---- */

step('7', '重打包（store 模式 + 正斜杠）与 zipalign');
const payload = path.join(BUILD, 'payload');
mkdirSync(payload, { recursive: true });
const unzip = run('tar.exe', ['-xf', baseApk, '-C', payload], { allowFail: true });
if (!unzip.ok) { console.error(C.red('解包 base.apk 失败')); console.error(unzip.out.slice(0, 2000)); process.exit(3); }
copyFileSync(dex, path.join(payload, 'classes.dex'));
const unsigned = path.join(BUILD, 'unsigned.apk');
const jar = run(path.join(JDK, 'bin', 'jar.exe'), ['cf0M', unsigned, '-C', payload, '.'], { allowFail: true });
if (!jar.ok || !existsSync(unsigned)) {
  console.log(C.yellow('    jar 重打包失败，改用 zip'));
  rmSync(unsigned, { force: true });
  run('tar.exe', ['-a', '-c', '-f', unsigned, '-C', payload, '.']);
}
const aligned = path.join(BUILD, 'aligned.apk');
run(path.join(BT, 'zipalign.exe'), ['-f', '-p', '4', unsigned, aligned]);
ok('aligned.apk');

/* --------------------------------------------------------------- 8. 签名 ---- */

step('8', '签名 APK');
const ks = path.join(AND, 'debug.keystore');
const keytool = path.join(JDK, 'bin', 'keytool.exe');
if (!existsSync(ks)) {
  run(keytool, [
    '-genkeypair', '-keystore', ks, '-alias', 'androiddebugkey',
    '-storepass', 'android', '-keypass', 'android',
    '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
    '-dname', 'CN=Android Debug,O=Android,C=US',
  ]);
  ok('已生成 debug.keystore');
}
const signed = path.join(BUILD, 'app.apk');
run(path.join(BT, 'apksigner.bat'), [
  'sign',
  '--ks', ks, '--ks-pass', 'pass:android', '--key-pass', 'pass:android',
  '--min-sdk-version', '24',
  '--out', signed, aligned,
]);
if (!existsSync(signed)) { console.error(C.red('apksigner 未产出 apk')); process.exit(3); }

/* ------------------------------------------------------------ 9. 校验/产物 ---- */

step('9', '校验并输出');
const verify = run(path.join(BT, 'apksigner.bat'), ['verify', '--verbose', signed], { allowFail: true });
const vLines = verify.out.split(/\r?\n/).filter((l) => /Verified|v1 scheme|v2 scheme|v3 scheme|ERROR/i.test(l));
vLines.forEach((l) => ok(l.trim()));
if (!/Verified|schemes/i.test(verify.out)) {
  console.error(C.red('签名校验失败'));
  console.error(verify.out.slice(0, 2000));
  process.exit(4);
}

mkdirSync(DIST, { recursive: true });
const finalApk = path.join(DIST, `DreikanterCut-${VERSION}-android.apk`);
copyFileSync(signed, finalApk);
const size = (statSync(finalApk).size / 1048576).toFixed(2);

// 快速结构检查：assets 是否齐备
const listing = run('tar.exe', ['-tf', finalApk], { allowFail: true }).out;
const required = ['assets/www/index.html', 'assets/www/src/main.js', 'assets/www/plugins/plugins.json', 'classes.dex', 'AndroidManifest.xml'];
const missing = required.filter((r) => !listing.includes(r));
if (missing.length) {
  console.error(C.red('APK 内缺少：' + missing.join(', ')));
  process.exit(5);
}
writeFileSync(path.join(DIST, 'ANDROID-BUILD-INFO.txt'),
  `package ${PKG}\nversion ${VERSION} (${VERSION_CODE})\nminSdk 24 targetSdk 34\nbuilt ${new Date().toISOString()}\n`, 'utf8');

console.log(C.green(`\nAPK 完成：${finalApk}（${size} MB）`));
console.log(C.dim('  安装：adb install -r "' + finalApk + '"'));
console.log(C.dim('  或把 APK 传到手机上直接安装（需允许未知来源）'));
