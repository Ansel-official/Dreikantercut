# 插件开发指南

DreikanterCut 的插件就是**一个目录 + 一个 ES Module**，不需要编译、不需要重启
（改完刷新窗口即可）。宿主在启动时读取清单并动态 `import()` 每个插件。

## 目录与清单

```
plugins/
  plugins.json           ← 登记表（宿主只认这里列出的插件）
  my-plugin/
    plugin.json          ← 元信息（可选，宿主只用 plugins.json）
    index.js             ← 入口模块
```

`plugins/plugins.json`：

```json
{
  "format": "dreikantercut-plugins",
  "version": 1,
  "plugins": [
    {
      "id": "my-plugin",
      "dir": "my-plugin",
      "name": "我的插件",
      "version": "1.0.0",
      "author": "你的名字",
      "description": "一句话说明这个插件做什么",
      "main": "index.js",
      "category": "效果",
      "default": true
    }
  ]
}
```

- `id` 唯一；`dir` 是相对 `plugins/` 的目录名；`main` 是入口文件名。
- `default: false` 表示默认不加载（用户可在「插件」面板里开启）。
- 用户启停状态存在 `localStorage["dkc.plugins.v1"]`（插件 id 数组）。

## 入口模块

```js
export function activate(api) {
  // 在这里注册你的扩展点
}

// 可选：插件被禁用/卸载时调用
export function deactivate() { }
```

## api

| 成员 | 说明 |
|---|---|
| `api.version` | 插件自身版本字符串 |
| `api.host` | `{ name: 'DreikanterCut', api: 1 }` |
| `api.store` | 全局状态（见下） |
| `api.registerEffect(def)` | 注册特效，返回收到的定义 |
| `api.registerTransition(def)` | 注册转场 |
| `api.registerPanel(def)` | 注册左侧「插件」页里的面板 |
| `api.registerCommand(def)` | 注册命令（进命令面板，可绑快捷键） |
| `api.registerExporter(def)` | 注册导出器（**实验性**：已收集，1.1 接入导出对话框） |
| `api.toast(msg, level)` | 轻提示，`level`: `info` / `ok` / `warn` / `err` |
| `api.log(...args)` | 带前缀的 console.log |
| `api.project` | 当前工程对象（只读使用，改动请走事务） |

`api.store` 常用成员：

```js
api.store.project          // { tracks, clips, media, markers, fps, width, height, settings, ... }
api.store.selection        // Set<clipId>
api.store.selectedClips()  // Clip[]
api.store.playhead         // 播放头（秒）
api.store.begin(label)     // 开始一个可撤销事务
api.store.commit()         // 提交（写入撤销栈）
api.store.live()           // 拖动中的实时刷新（不写撤销栈）
api.store.on(event, fn)    // project / change / selection / playhead / media / transport
```

> 修改任何工程数据都必须包在 `begin(...)` / `commit()` 之间，否则不会进撤销栈。

## 特效

```js
api.registerEffect({
  id: 'myEffect',            // 全局唯一
  name: '我的特效',
  category: '风格',          // 分组名，会出现在特效面板
  kind: 'overlay',           // filter | overlay | pixel | matrix
  params: [
    { key: 'amount', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5, unit: '' },
    { key: 'mode',   label: '模式', type: 'select', default: 'a', options: [{ value: 'a', label: 'A' }] },
    { key: 'on',     label: '启用', type: 'toggle', default: true },
    { key: 'tint',   label: '颜色', type: 'color', default: '#ff8800' },
  ],
  apply(ctx, env) {
    const { p } = env;        // p = 合并默认值后的参数
    // ...
  },
});
```

四种 `kind` 的区别（决定渲染时机）：

| kind | 时机 | 适合 |
|---|---|---|
| `filter` | 绘制片段时合并进 `ctx.filter` | 纯色彩/模糊类，性能最好 |
| `matrix` | 绘制片段时修改变换矩阵 | 镜像、旋转、几何变形 |
| `overlay` | 片段绘制完成后叠加绘制 | 暗角、颗粒、泛光、遮幅 |
| `pixel` | 片段绘制完成后读写像素 | 抠像、马赛克、通道错位 |

`filter` 用另一个函数返回 CSS 滤镜串：

```js
api.registerEffect({
  id: 'warmth', name: '暖色', kind: 'filter',
  params: [{ key: 'v', label: '强度', type: 'range', min: 0, max: 2, step: 0.01, default: 1 }],
  filter: (p) => `sepia(${p.v * 0.3}) saturate(${1 + p.v * 0.2})`,
});
```

`matrix` 收到的是**工程坐标**下的宽度高度：

```js
matrix(ctx, { w, h, p }) {
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
}
```

`apply(ctx, env)` 的 env：

| 字段 | 说明 |
|---|---|
| `w`, `h` | 当前画布像素（已含预览缩放） |
| `q` | 预览缩放比（1 = 全分辨率） |
| `time` | 时间线绝对时间（秒） |
| `tLocal` | 片段内时间（秒） |
| `p` | 参数对象 |
| `src` | 已绘制好的片段 canvas（可直接 drawImage） |
| `scratch(w, h)` | 取一块离屏 canvas（同尺寸复用） |
| `fx` | 特效实例（可读 `fx.enabled`） |
| `project` | 工程对象 |

`pixel` 类注意性能：`getImageData` 是全画布拷贝，1080p 全分辨率下很重。
建议只在必要时使用，或让参数默认值偏保守。

## 转场

```js
api.registerTransition({
  id: 'myWipe',
  name: '我的擦除',
  category: '擦除',
  composite({ ctx, from, to, u, w, h }) {
    // from/to 是两张同尺寸 canvas，u 从 0 → 1
    ctx.drawImage(from, 0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w * u, h);
    ctx.clip();
    ctx.drawImage(to, 0, 0, w, h);
    ctx.restore();
  },
});
```

## 面板

```js
api.registerPanel({
  id: 'myPanel',
  title: '我的面板',
  render(container, app) {
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.textContent = '把所有片段设为 3 秒';
    btn.onclick = () => {
      api.store.begin('批量时长');
      for (const c of api.store.project.clips) c.duration = 3;
      api.store.commit();
    };
    container.append(btn);
  },
});
```

面板会出现在左侧「插件」标签页底部；`app` 是完整应用对象（`app.view`、`app.edit`、`app.file`…）。

## 命令

```js
api.registerCommand({
  id: 'myAction',            // 会被包成 `my-plugin.myAction`
  title: '插件：做点什么',
  group: '插件',
  key: 'mod+shift+m',        // 可选，见 docs/SHORTCUTS.md 的写法
  run(app) { /* ... */ },
});
```

注册后立即出现在命令面板（`Ctrl+K`）中，`key` 有冲突时以先注册者为准。

## 调试

- 桌面端：`Ctrl+Shift+I` 打开开发者工具。
- 浏览器：直接 F12。
- 插件报错会显示在「插件」面板与诊断面板里；单个插件失败不影响其他插件。
- 改完 `index.js` 后刷新窗口即可（宿主用 `?v=<version>` 破缓存，
  若没生效就把 `plugins.json` 里的 version 改一下）。

## 自带示例

| 插件 | 演示的扩展点 |
|---|---|
| `plugins/letterbox` | `overlay` 特效 + 参数（select/range/color） |
| `plugins/rgb-split` | `pixel` 特效 + 边界处理 |
| `plugins/quick-ops` | `panel` + `command`，以及 `begin/commit` 事务 |
