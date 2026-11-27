/**
 * GitHub 发布脚本：补仓库简介/话题 + 建 Release + 上传产物。
 *   GITHUB_TOKEN=ghp_xxx node tools/gh-publish.mjs [--dry]
 * 只读 token 环境变量，不落盘。
 */
import { readFileSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OWNER = 'Ansel-official';
const REPO = 'Dreikantercut';
const VERSION = '1.1.0';
const TAG = `v${VERSION}`;

const TOKEN = process.env.GITHUB_TOKEN || (existsSync(path.join(process.env.TEMP || '', 'dkc-gh-token.txt'))
  ? readFileSync(path.join(process.env.TEMP, 'dkc-gh-token.txt'), 'utf8').trim()
  : '');
const DRY = process.argv.includes('--dry');

const API = 'https://api.github.com';
const headers = {
  Authorization: `token ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'dreikantercut-release',
  'X-GitHub-Api-Version': '2022-11-28',
};

const DESCRIPTION = '轻量非线性剪辑器：多轨时间线、关键帧、插件、离线 MP4 导出（纯前端，零依赖）';
const TOPICS = ['video-editor', 'nle', 'timeline', 'webcodecs', 'electron', 'android', 'javascript', 'no-dependencies'];

const ASSETS = [
  { file: path.join(ROOT, 'dist', `DreikanterCut-${VERSION}-android.apk`), type: 'application/vnd.android.package-archive', label: 'Android APK' },
  { file: path.join(ROOT, 'dist', `DreikanterCut-${VERSION}-win-x64.zip`), type: 'application/zip', label: 'Windows x64 便携包' },
];

const NOTES = `## DreikanterCut v${VERSION}

轻量、直接、可控的非线性剪辑器。纯前端引擎，零第三方运行时依赖；
Windows / Android / 浏览器三端同源。

### 这个版本新增
- **12 个风格滤镜**：电影青橙 / 胶片暖调 / 黑白纪实 / 高反差 / 褪色 / 冷调夜景 / 日落 / 森系 / 赛博霓虹 / 复古 VHS / 奶油柔光 / 纪实中性（强度可调）
- **历史记录面板**（\`Ctrl+Alt+Z\`）：最近 120 步编辑任选一步跳回
- **导出平台预设**：B站 1080p / YouTube 60 / 抖音竖屏 / 小红书 3:4 / 方形 1:1
- **画幅快捷切换**：16:9 / 9:16 / 1:1 / 4:5 / 2.39:1 / 1440p
- **Alt + 拖动 = 复制拖动**、**波纹拖动**（同轨后续片段跟随）
- 导出前素材体检、音频总线限幅
- 多轨导出并行走帧解码

### 下载
| 平台 | 文件 | 说明 |
|---|---|---|
| Windows x64 | \`DreikanterCut-${VERSION}-win-x64.zip\` | 解压后双击 \`DreikanterCut.exe\`，免安装 |
| Android | \`DreikanterCut-${VERSION}-android.apk\` | minSdk 24，允许未知来源安装 |
| Web | 源码 \`app/\` 静态托管即可 | \`node tools/serve.mjs 4331\` |

> APK 使用 debug 签名（自带 keystore），仅供自用/测试；上架商店请自行重签。

### 验证
- 浏览器端到端 26 项（合成 / 播放 / 分割 / 撤销 / 字幕 / MP4 导出回读 / 窄屏 / 控制台零报错）
- 桌面端 6 项（Electron 33、WebCodecs、MP4 导出回读、插件加载）

### 已知限制
- 逐帧 seek 导出，1080p 约 1–3× 实时（换帧准确）
- 变速会同步改变音高（预览与导出行为一致）
- APK 未在真机验证，仅完成签名与结构校验
`;

async function api(pathname, opts = {}) {
  const url = pathname.startsWith('http') ? pathname : `${API}${pathname}`;
  const res = await fetch(url, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { }
  if (!res.ok) {
    throw new Error(`${opts.method || 'GET'} ${pathname} → ${res.status} ${text.slice(0, 300)}`);
  }
  return json;
}

async function main() {
  if (!TOKEN) {
    console.error('缺少 GITHUB_TOKEN（或 %TEMP%\\dkc-gh-token.txt）');
    process.exit(2);
  }
  const me = await api('/user');
  console.log(`token 身份：${me.login}`);

  // 1) 简介 + 主页 + topics
  if (DRY) {
    console.log('[dry] PATCH repo', DESCRIPTION);
  } else {
    await api(`/repos/${OWNER}/${REPO}`, {
      method: 'PATCH',
      body: JSON.stringify({ description: DESCRIPTION, homepage: 'https://github.com/Ansel-official/Dreikantercut' }),
    });
    console.log('✓ 仓库简介已更新');
    try {
      const t = await api(`/repos/${OWNER}/${REPO}/topics`, {
        method: 'PUT',
        headers: { Accept: 'application/vnd.github.mercy-preview+json' },
        body: JSON.stringify({ names: TOPICS }),
      });
      console.log(`✓ 话题：${(t.names || []).join(', ')}`);
    } catch (e) {
      console.warn('话题设置失败（可忽略）：' + e.message);
    }
  }

  // 2) Release
  let release = null;
  try {
    release = await api(`/repos/${OWNER}/${REPO}/releases/tags/${TAG}`);
    console.log(`ℹ Release ${TAG} 已存在`);
  } catch {
    if (DRY) {
      console.log('[dry] create release', TAG);
    } else {
      release = await api(`/repos/${OWNER}/${REPO}/releases`, {
        method: 'POST',
        body: JSON.stringify({
          tag_name: TAG,
          name: `DreikanterCut ${TAG}`,
          body: NOTES,
          draft: false,
          prerelease: false,
        }),
      });
      console.log(`✓ Release 已创建：${release.html_url}`);
    }
  }

  // 3) 上传产物
  for (const a of ASSETS) {
    if (!existsSync(a.file)) { console.warn(`跳过（文件不存在）：${a.file}`); continue; }
    const size = statSync(a.file).size;
    const name = path.basename(a.file);
    if (DRY) { console.log(`[dry] upload ${name} (${(size / 1048576).toFixed(1)} MB)`); continue; }
    const existing = (release.assets || []).find((x) => x.name === name);
    if (existing) { console.log(`ℹ 已存在资产：${name}`); continue; }
    console.log(`↑ 上传 ${name}（${(size / 1048576).toFixed(1)} MB）…`);
    const uploadUrl = `https://uploads.github.com/repos/${OWNER}/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`;
    const buf = readFileSync(a.file);
    const t0 = Date.now();
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': a.type, 'Content-Length': String(buf.length) },
      body: buf,
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`上传失败 ${res.status}: ${txt.slice(0, 300)}`);
    }
    const j = await res.json();
    console.log(`✓ ${name} → ${(j.size / 1048576).toFixed(1)} MB（${((Date.now() - t0) / 1000).toFixed(1)}s）`);
    console.log(`   ${j.browser_download_url}`);
  }

  const final = await api(`/repos/${OWNER}/${REPO}`);
  console.log('\n=== 完成 ===');
  console.log(`仓库： ${final.html_url}`);
  console.log(`简介： ${final.description}`);
  console.log(`话题： ${(final.topics || []).join(', ') || '（无）'}`);
  console.log(`Release： ${release ? release.html_url : '(未创建)'}`);
}

main().catch((e) => {
  console.error('发布失败：', e.message);
  process.exit(1);
});
