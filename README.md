# DreikanterCut

> 轻量、直接、可控的非线性剪辑器 · **v1.1**
> 纯前端引擎，零第三方运行时依赖 · 桌面端 EXE / 安卓 APK / 浏览器三形态同源
> © 2026 Apsis severs & Ansel Design · [MIT License](LICENSE)

---

## 这是什么

一个**不用注册、不用联网、不塞 AI 功能**的剪辑器。

参照达芬奇（DaVinci Resolve）的轨道语义与快捷键习惯，参照剪映的素材池与上手成本，
UI 走「石墨灰 + 单一琥珀强调色 + 1px 描边」的工具型审美：没有渐变、没有毛玻璃、
没有大圆角、没有 emoji 装饰。信息密度优先。

它能做的事情是实打实的：多轨时间线、逐帧吸附、关键帧、转场、24 个内置特效、
文字动画、H.264 导出（自带 MP4 封装器）、插件扩展、工程可保存可迁移。

---

## 三个形态

| 形态 | 产物 | 说明 |
|---|---|---|
| Windows | `dist/win-unpacked/DreikanterCut.exe` | Electron 33 外壳，内置本地 HTTP 服务；原生保存对话框；`npm run build:desktop` 一键打包 |
| Android | `dist/DreikanterCut-1.1.0-android.apk` | WebView 外壳 + 内置 `NanoServer`（解决 ES Module 的 CORS 与视频 Range 拖动）；`npm run build:android` |
| Web | `npm start` → <http://127.0.0.1:4331> | 直接静态托管 `app/` 即可，无需构建步骤 |

三端共用 `app/` 里同一份代码，没有平台分支逻辑（只通过 `window.dkc` 判断是否在桌面壳里）。

## 下载

| 平台 | 文件 | 大小 |
|---|---|---|
| Windows x64 | [DreikanterCut-1.1.0-win-x64.zip](https://github.com/Ansel-official/Dreikantercut/releases/download/v1.1.0/DreikanterCut-1.1.0-win-x64.zip) | 108.6 MB |
| Android | [DreikanterCut-1.1.0-android.apk](https://github.com/Ansel-official/Dreikantercut/releases/download/v1.1.0/DreikanterCut-1.1.0-android.apk) | 0.4 MB |
| 源码 | `git clone git@github.com:Ansel-official/Dreikantercut.git` | — |

历史版本见 [Releases](https://github.com/Ansel-official/Dreikantercut/releases)。

> APK 使用调试签名（keystore 在构建脚本里自动生成），仅供自用/内测；要上架应用商店请自行重签。

---

## 60 秒上手

1. **导入**：拖文件到窗口任意位置，或 `Ctrl+I`。支持 MP4/MOV/WebM/MKV、MP3/WAV/M4A/FLAC、PNG/JPG/WebP。
2. **上轨**：把素材从左侧拖到时间线；双击素材卡则插入播放头所在位置。
3. **剪**：`空格` 播放，`←/→` 逐帧，`Ctrl+B` 在播放头分割，拖片段两端裁剪。
4. **加东西**：左栏标签切换特效 / 转场 / 文字；选中片段后点一下即可应用。
5. **调**：右侧检查器改变换、裁切、文字、音量；点菱形按钮打关键帧。
6. **出**：`Ctrl+E` 导出。默认 MP4（H.264 + AAC），编码在本地完成，不上传。

快捷键全表见 [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md)，或按 `?`。

---

## 界面

![编辑器](docs/screenshots/editor.png)

![导出](docs/screenshots/export.png)

<table><tr>
<td><img src="docs/screenshots/desktop.png" alt="桌面端" /></td>
<td><img src="docs/screenshots/mobile.png" alt="手机端" width="260" /></td>
</tr></table>

---

## 功能清单（v1.1）

**时间线**
- 无限视频/音频轨，可增删、锁定、隐藏、静音、独奏；轨道颜色与高度独立
- 片段移动 / 左裁 / 右裁 / 覆盖式落位（重叠自动切割）/ 波纹删除 / **波纹拖动**
- **Alt + 拖动复制片段**；`Shift` 多选；跨轨拖动（音视频轨道类型校验）
- 吸附到片段边缘、播放头、标记、入出点（可关，`N`）
- 剃刀工具（`C`）点击即切，波纹工具（`R`）删后自动补位
- 视口式标尺（长工程不产生超大 canvas）、`Ctrl+滚轮` 以光标为中心缩放
- 标记 `M`、入出点 `I/O`、只导出区间
- **历史记录面板**：列出最近 120 步编辑，点任意一步跳回
- 撤销/重做 120 步（快照式，覆盖任意编辑路径）

**画面**
- Canvas 合成器：变换（位置/缩放/旋转/不透明度）、裁切、混合模式（8 种）
- 关键帧：位置、缩放、旋转、不透明度、音量；5 种缓动 + 保持
- **12 个一键风格滤镜**（电影青橙 / 胶片暖调 / 黑白 / 高反差 / 褪色 / 冷调夜景 /
  日落 / 森系 / 赛博 / VHS / 奶油 / 纪实），强度可调
- 24 个内置特效：亮度/对比度/饱和度/色相/曝光/黑白/棕褐/反相/模糊/锐度、
  暗角/颗粒/色温/色调/泛光/扫描线/旧胶片、色键抠像/马赛克/色调分离、
  水平镜像/垂直翻转/画面旋转
- 12 种转场：交叉溶解、渐隐黑/白、四向擦除、推移、放大推近、模糊溶解、像素溶解
- 文字：7 种字体预设、字号/字重/颜色/描边/阴影/背景板/对齐/自动换行、
  7 种入场动画（淡入淡出、上滑、下滑、弹出、模糊聚焦、打字机）
- 字幕：`SRT` 一键导入（自动建「字幕」轨并套用字幕样式）、从文字片段反向导出 `SRT`
- 纯色/渐变生成器、图片片段、画面填充（cover）一键切换
- **画幅快捷切换**：16:9 / 9:16 / 1:1 / 4:5 / 2.39:1 / 1440p（可撤销）

**声音**
- 片段音量 + 关键帧包络 + 淡入淡出，轨道静音/独奏
- 波形显示（导入时离线分析峰值）
- 导出时用 `OfflineAudioContext` 离线混音，非实时录制

**导出**
- MP4 / H.264 + AAC：WebCodecs 编码 + **自写 ISO BMFF 封装器**（ftyp/mdat/moov、stts/stss/stsc/stsz/stco、avcC/esds 全套）
- **平台预设**：B站 1080p / YouTube 60 / 抖音竖屏 / 小红书 3:4 / 方形 —— 分辨率+帧率+码率一键套用
- 多轨画面并行走帧解码；音频走离线混音 + 总线限幅（不削波）
- 导出前体检：素材丢失先提示
- WebM 兜底（MediaRecorder，不支持 WebCodecs 的环境）
- PNG 静帧、WAV 混音导出
- 结束自动回读校验（用 `<video>` 解一遍，确认容器与解码正常）

**工程**
- IndexedDB 自动保存（1.5s 防抖）+ 崩溃恢复
- 最近工程列表、工程另存为 `.dkcut`（纯 JSON）
- 素材 Blob 持久化，刷新后无需重新导入；丢失素材可右键重新链接
- 诊断面板：编码能力、存储占用、插件状态、UA

**插件**
- `plugins/<id>/plugin.json` + ESM 入口，运行时动态加载
- 五类扩展点：effect / transition / panel / command / exporter
- 自带 3 个示例插件：宽银幕遮幅、RGB 分离、批量工具（含面板与命令）
- 设置持久化、启停即时生效，详见 [`docs/PLUGIN_API.md`](docs/PLUGIN_API.md)

---

## 开发

```bash
# 只依赖 Node ≥ 18，无 npm 依赖
node tools/serve.mjs 4331      # 起开发服务器
node tools/e2e.mjs             # 无头 Edge 跑 26 项端到端自检 + 截图到 shots/
node tools/e2e-desktop.mjs     # 桌面端冒烟（需先打包）
node tools/build-desktop.mjs   # 打包 EXE（需要本地 Electron 运行时，见下）
node tools/build-android.mjs   # 打包 APK（需要 JDK 17 + Android SDK 34）
```

**桌面端运行时**：`build-desktop.mjs` 按以下顺序找 Electron 的 `dist` 目录——
环境变量 `DKC_ELECTRON_DIST` → 本工程 `node_modules/electron/dist` → 同级工程 → `%LOCALAPPDATA%\electron\Cache`。
找不到就先 `npm i -D electron@33`（约 270MB）。

**安卓工具链**：默认读 `E:\toolchain\jdk-17` 与 `E:\toolchain\android-sdk`，
可用 `--jdk` / `--sdk` 或环境变量 `DKC_JDK` / `DKC_SDK` 覆盖。

目录结构：

```
app/                   纯前端应用（无构建）
  src/core/            引擎：模型、合成器、特效、导出、存储、插件宿主
  src/ui/              界面：时间线（DOM+Canvas 标尺）、监视器、检查器、媒体池
  styles/app.css       设计系统与全部样式
plugins/               插件（含 examples）
platforms/desktop/     Electron 主进程 / 预加载 / package.json
platforms/android/     Android 清单 / Java 外壳 / NanoServer / 资源
tools/                 服务器、CDP 测试器、打包脚本、图标生成
docs/                  插件 API、快捷键、架构说明
```

架构与数据流见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

---

## 已知限制（说在前面）

- **没有硬件加速编码**：WebCodecs 走软件编码，1080p 大致 1–3× 实时，取决于素材数量与解码压力。
- **导出采用逐帧 seek**：精度高，但长片段比实时录制慢；这是换取「帧准确」的代价。
- **变速只做时间重映射**：不做光流插帧；变速会同步改变音高（预览与导出一致，不做变速不变调）。
- **没有多机位、没有调色节点树、没有音频波形剪辑（音频跟随视频）**——这些留给 2.x。
- **APK 未在真机验证**：本机无 Android 设备/模拟器，仅完成静态校验（签名 v2/v3、assets 完整性、dex 生成）。首次真机运行如遇问题请开 issue。
- **桌面端沙盒环境**：部分受限终端（例如被作业对象接管的 CI 会话）里 Chromium 无法创建子进程，
  需要 `--no-sandbox` 或在会话外启动；普通用户双击 exe 不受影响。

---

## 协议

MIT。可以商用、可以闭源分发、可以改名换皮，保留版权声明即可。
