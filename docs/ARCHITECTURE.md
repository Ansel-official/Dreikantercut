# 架构说明

## 一句话

**一个合成器，三种出口。** 预览、帧导出、视频导出走同一套 `Compositor.render()`，
所以「监视器里看到的」和「导出的」是同一份绘制结果。

## 分层

```
┌─────────────────────────────── UI (DOM) ───────────────────────────────┐
│ shell(app.js)  mediaPanel  viewer  inspector  timeline  palette  dialogs │
└───────────────┬────────────────────────────────────────────────────────┘
                │ 命令 / 事务
┌───────────────▼────────────── 状态层 ───────────────────────────────────┐
│ Store: project + selection + playhead + undo(快照) + 事件总线             │
└───────────────┬────────────────────────────────────────────────────────┘
                │
┌───────────────▼────────────── 引擎层 ───────────────────────────────────┐
│ model(数据)  ops(编辑)  render(合成)  effects  transitions  media        │
│ export(编码/封装)  storage(IDB)  plugins(宿主)  commands(命令表)          │
└─────────────────────────────────────────────────────────────────────────┘
```

UI 只做三件事：**读状态、发命令、渲染自身**。所有结构性修改都必须经过
`store.begin(label)` / `store.commit()`（或在拖动中用 `store.live()`），
这样撤销栈、自动保存、脏标记都不需要各处重复处理。

## 数据模型

```jsonc
{
  "schema": 1, "version": "1.0.0",
  "fps": 30, "width": 1920, "height": 1080, "sampleRate": 48000,
  "tracks": [                     // 数组顺序 = 画面上下顺序（第 0 个在最上层）
    { "id": "trk_v2", "kind": "video", "name": "V2", "label": "叠加层",
      "height": 56, "muted": false, "hidden": false, "locked": false, "solo": false }
  ],
  "clips": [
    { "id": "clp_x", "trackId": "trk_v2", "kind": "video|audio|image|text|solid",
      "start": 0, "duration": 3, "inPoint": 0, "speed": 1,
      "mediaId": "med_x",
      "transform": { "x": 0, "y": 0, "scale": 1, "rotate": 0, "opacity": 1 },
      "crop": { "l": 0, "t": 0, "r": 0, "b": 0 },
      "effects": [ { "id": "fx_1", "type": "vignette", "enabled": true, "params": {} } ],
      "transitionIn": { "type": "crossfade", "duration": 0.6 },
      "kf": { "transform.opacity": [ { "t": 0, "v": 0, "e": "linear" } ] },
      "text": { "content": "…" }   // 仅文字片段
    }
  ],
  "markers": [ { "id": "mk_1", "t": 12.5, "color": "#5b8fb9" } ],
  "inPoint": null, "outPoint": null,
  "media": [ { "id": "med_x", "kind": "video", "duration": 3, "width": 640, "height": 360,
               "thumb": "data:image/jpeg;…", "hasAudio": true, "missing": false } ]
}
```

几点约定：

- **时间单位统一为秒**（浮点），帧率只用于时间码显示与导出帧数换算。
- **`inPoint`** 是片段在源素材里的起点；`sourceTime(clip, t) = inPoint + (t - start) * speed`。
- **关键帧用 CSS 风格的 `transform.opacity` 路径**，读写都走 `clipProp/setClipProp`，
  因此给插件新增属性不需要改任何模型代码。
- **重叠即覆盖**：`placeClip()` 会把目标区间内的旧片段裁边、切段或整段删除。

## 渲染管线

```
render(ctx, {project, time, frameFor})
  ├─ 清空为黑
  ├─ 视频轨倒序（底层先画）
  │    ├─ 找到 time 上的片段
  │    ├─ 有转场且 time 在转场区间 → 画 A、画 B、transition.composite()
  │    └─ 否则 _renderClipTo(layerA) → _blit 到主画布
  │         ├─ text/solid → 直接用 Canvas 绘制
  │         ├─ media → frameFor(mediaId, sourceTime) 取 <video>/<img>
  │         ├─ transform（translate/rotate/scale）+ crop + matrix 特效
  │         ├─ ctx.filter = 各 filter 特效拼接
  │         ├─ overlay / pixel 特效按顺序执行
  │         └─ 回到主画布时应用 opacity 与混合模式
```

- 画布尺寸 = `project.width × previewScale`，所以预览与导出的坐标完全一致，
  只是设备像素不同。
- `frameFor` 由 `MediaPool` 提供：**按 clip.id 分配 `<video>` 元素**，
  同一素材在不同片段上不会被串帧；元素数超过 18 个时按 LRU 回收。
- 预览播放时 `media.sync(t, playing)` 负责同步：播放中允许 0.25s 漂移，
  暂停时按 0.02s 精度 seek，所以拖动播放头能立刻看到正确画面。

## 导出管线

```
exportVideo()
  ├─ 逐帧：t = start + i/fps
  │    ├─ 收集该帧需要的片段（含转场里的前一段）
  │    ├─ Promise.all 并行 await pool.seekClipFrame(clip, t)   // 不同片段用不同解码元素
  │    ├─ compositor.render(...)              // 与预览同一个合成器
  │    └─ new VideoFrame(canvas) → VideoEncoder.encode()
  ├─ 音频：OfflineAudioContext 离线混音
  │    ├─ decodeAudioData 缓存每个素材
  │    ├─ 每个片段一个 BufferSource + GainNode（音量关键帧 20Hz 采样成 automation）
  │    ├─ 所有片段汇入总线 DynamicsCompressor 限幅（-3dB / 12:1）
  │    └─ 渲染完成 → AudioEncoder(AAC) 分 1024 帧喂入
  └─ Mp4Muxer
       ├─ ftyp
       ├─ mdat（视频样本、音频样本顺序拼接，记录起始偏移）
       └─ moov
            ├─ mvhd
            ├─ trak(video): tkhd/mdia/mdhd/hdlr/minf(vmhd,dinf,stbl)
            │     stbl = stsd(avc1→avcC) stts stss stsc stsz stco
            └─ trak(audio): … stsd(mp4a→esds) stts stsc stsz stco
```

**为什么自己写封装器**：WebCodecs 只吐裸 H.264/AAC 数据，要落成能被播放器识别的
MP4 就必须自己拼 ISO BMFF。好处是整条链路没有黑盒，`avcC`、`stss`
（关键帧表）、`esds` 都是可见可控的，出了问题能拆开看。

**为什么逐帧 seek**：为了帧准确。代价是速度受解码器 seek 性能限制；
替代方案（实时录制）快但会丢帧、且受 UI 卡顿影响。

## 存储

| 位置 | 内容 |
|---|---|
| IndexedDB `dreikantercut` → `projects` | 工程记录（JSON 字符串 + 缩略图 + 统计） |
| IndexedDB → `blobs`（key = mediaId） | 原始素材 Blob（按素材去重，多工程共享） |
| IndexedDB → `kv` | `autosave`（1.5s 防抖）、UI 偏好 |
| `localStorage` | 插件启停列表 |

`.dkcut` 是纯 JSON 工程（不含素材），换机打开后素材显示为「丢失」，
在媒体池右键重新链接即可——这是有意的取舍：不把几百 MB 素材塞进工程文件。

## 插件宿主

`PluginHost.loadAll()` 读 `plugins/plugins.json`，对每个启用的插件
`import(url + '?v=' + version)`，用注入的 `api` 对象收下注册项：

- 特效/转场进注册表 → 面板与检查器自动出现
- 面板进「插件」标签页
- 命令进全局命令表 → 命令面板、快捷键、菜单都能用

卸载时调用清单里登记的 disposer 把注册项摘掉，因此启停不需要刷新页面。

## 测试

没有单元测试框架（零依赖），改用**无头浏览器跑真实界面**：

- `tools/cdp.mjs`：~150 行的 CDP 客户端（WebSocket 直连，Node 22+ 自带）
- `tools/e2e.mjs`：起服务器 → 启无头 Edge → 加载 `?test=1` → 跑 20 项断言 → 截图
- `tools/e2e-desktop.mjs`：连打包后的 Electron 实例，验证桥接/编码/插件
- `app/src/test-hooks.js`：用 WebCodecs **现场生成测试视频**（顺便验证 MP4 封装器）、
  正弦波 WAV、渐变 PNG，然后搭一条演示时间线

关键断言不是「元素存在」，而是「画面里真的有彩色像素」「文字真的渲染出来了」
「导出的 MP4 能被 `<video>` 解回来且时长/分辨率正确」。

## 性能取舍

| 选择 | 原因 |
|---|---|
| 时间线用 DOM 而不是 canvas | 片段数在几百级，DOM 命中测试/样式/可访问性更省事；标尺用 canvas 是因为刻度密集 |
| 标尺画布跟随视口（sticky） | 长工程（1 小时 × 高缩放）会产生几十万像素宽的 canvas，浏览器直接崩 |
| 预览默认 1/2 分辨率 | 1080p 全分辨率合成 + 多轨时，2D canvas 很快就会吃满 |
| 波形在导入时离线算峰值 | 播放时不用解码音频，只画 1600 个点 |
| 快照式撤销 | 实现简单、覆盖全路径；工程数据量小（片段级），不是瓶颈 |
