/**
 * 命令注册表 + 快捷键。
 * 插件通过 api.registerCommand 注册的命令也进入同一张表，可被命令面板检索。
 */
import { isMac } from './util.js';

export const registry = new Map();

export function register(def) {
  if (!def || !def.id) return null;
  registry.set(def.id, {
    group: '其它',
    key: null,
    ...def,
  });
  return registry.get(def.id);
}

export function unregister(id) { registry.delete(id); }
export function get(id) { return registry.get(id) || null; }
export function all() { return Array.from(registry.values()); }

export function groups() {
  const out = [];
  for (const c of all()) if (!out.includes(c.group)) out.push(c.group);
  return out;
}

export function keyOf(e) {
  const parts = [];
  const mac = isMac();
  if (mac ? e.metaKey : e.ctrlKey) parts.push('mod');
  if (mac ? e.ctrlKey : e.metaKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  let k = (e.key || '').toLowerCase();
  if (k === ' ' || k === 'spacebar') k = 'space';
  else if (k === 'escape') k = 'esc';
  else if (k === 'arrowleft') k = 'left';
  else if (k === 'arrowright') k = 'right';
  else if (k === 'arrowup') k = 'up';
  else if (k === 'arrowdown') k = 'down';
  else if (k === 'delete') k = 'del';
  else if (k === 'backspace') k = 'backspace';
  else if (k === 'enter') k = 'enter';
  // 符号键不区分 shift（shift+/ 得到 ?）
  const symbolic = k.length === 1 && !/[a-z0-9]/.test(k);
  if (e.shiftKey && !symbolic) parts.push('shift');
  parts.push(k);
  return parts.join('+');
}

export function matchCommand(e) {
  const k = keyOf(e);
  for (const c of all()) {
    const keys = Array.isArray(c.key) ? c.key : c.key ? [c.key] : [];
    if (keys.includes(k)) return c;
  }
  return null;
}

export function displayKey(key) {
  if (!key) return '';
  const mac = isMac();
  return key
    .split('+')
    .map((p) => {
      if (p === 'mod') return mac ? '⌘' : 'Ctrl';
      if (p === 'ctrl') return mac ? '⌃' : 'Ctrl';
      if (p === 'alt') return mac ? '⌥' : 'Alt';
      if (p === 'shift') return mac ? '⇧' : 'Shift';
      if (p === 'space') return 'Space';
      if (p === 'esc') return 'Esc';
      if (p === 'del') return 'Del';
      if (p === 'left') return '←';
      if (p === 'right') return '→';
      if (p === 'up') return '↑';
      if (p === 'down') return '↓';
      if (p === 'enter') return 'Enter';
      return p.length === 1 ? p.toUpperCase() : p;
    })
    .join(mac ? '' : '+');
}

export function run(id, app) {
  const cmd = get(id);
  if (!cmd) return false;
  if (cmd.enabled && !cmd.enabled(app)) return false;
  try {
    cmd.run(app);
    return true;
  } catch (e) {
    console.error('[command]', id, e);
    app?.toast?.(`命令失败：${cmd.title}`, 'err');
    return false;
  }
}

/* --------------------------------------------------------- 内置命令表 ---- */

export function installBuiltins(app) {
  const s = () => app.store;
  const sel = () => app.store.selectedClips();

  const defs = [
    /* 文件 */
    { id: 'file.new', title: '新建项目', group: '文件', key: 'mod+n', run: () => app.file.newProject() },
    { id: 'file.open', title: '打开工程…', group: '文件', key: 'mod+o', run: () => app.file.openProject() },
    { id: 'file.recent', title: '最近工程…', group: '文件', run: () => app.file.openRecent() },
    { id: 'file.save', title: '保存工程', group: '文件', key: 'mod+s', run: () => app.file.saveProject() },
    { id: 'file.saveAs', title: '工程另存为…', group: '文件', key: 'mod+shift+s', run: () => app.file.saveProject(true) },
    { id: 'file.import', title: '导入媒体…', group: '文件', key: 'mod+i', run: () => app.file.importMedia() },
    { id: 'file.export', title: '导出视频…', group: '文件', key: 'mod+e', run: () => app.file.exportDialog() },
    { id: 'file.exportFrame', title: '导出当前帧 PNG', group: '文件', key: 'mod+shift+e', run: () => app.file.exportFrame() },
    { id: 'file.importSrt', title: '导入字幕 (SRT)…', group: '文件', key: 'mod+shift+i', run: () => app.file.importSrt() },
    { id: 'file.exportSrt', title: '导出字幕 (SRT)…', group: '文件', run: () => app.file.exportSrt() },

    /* 编辑 */
    { id: 'edit.undo', title: '撤销', group: '编辑', key: 'mod+z', enabled: () => s().canUndo, run: () => s().undo() },
    { id: 'edit.redo', title: '重做', group: '编辑', key: ['mod+shift+z', 'mod+y'], enabled: () => s().canRedo, run: () => s().redo() },
    { id: 'edit.history', title: '历史记录…', group: '编辑', key: 'mod+alt+z', run: () => app.view.openHistory() },
    { id: 'edit.cut', title: '剪切片段', group: '编辑', key: 'mod+x', run: () => app.edit.cut() },
    { id: 'edit.copy', title: '复制片段', group: '编辑', key: 'mod+c', run: () => app.edit.copy() },
    { id: 'edit.paste', title: '粘贴到播放头', group: '编辑', key: 'mod+v', run: () => app.edit.paste() },
    { id: 'edit.delete', title: '删除片段', group: '编辑', key: ['del', 'backspace'], run: () => app.edit.deleteSelection(false) },
    { id: 'edit.rippleDelete', title: '波纹删除', group: '编辑', key: 'shift+del', run: () => app.edit.deleteSelection(true) },
    { id: 'edit.duplicate', title: '复制片段到后方', group: '编辑', key: 'mod+d', run: () => app.edit.duplicate() },
    { id: 'edit.selectAll', title: '全选片段', group: '编辑', key: 'mod+a', run: () => s().selectAll() },
    { id: 'edit.deselect', title: '取消选择', group: '编辑', key: 'mod+shift+a', run: () => s().clearSelection() },
    { id: 'edit.split', title: '在播放头分割', group: '编辑', key: 'mod+b', run: () => app.edit.split() },
    { id: 'edit.detachAudio', title: '分离音频', group: '编辑', run: () => app.edit.detachAudio() },

    /* 片段 */
    { id: 'clip.addTransition', title: '添加默认转场', group: '片段', key: 'mod+t', run: () => app.clip.addTransition() },
    { id: 'clip.removeTransition', title: '移除转场', group: '片段', run: () => app.clip.removeTransition() },
    { id: 'clip.resetTransform', title: '重置变换与裁切', group: '片段', key: 'mod+shift+r', run: () => app.clip.resetTransform() },
    { id: 'clip.speed', title: '设置速度…', group: '片段', run: () => app.clip.speedDialog() },
    { id: 'clip.fitFill', title: '画面填充（裁切铺满）', group: '片段', run: () => app.clip.fitFill() },
    { id: 'clip.fitContain', title: '恢复完整画面', group: '片段', run: () => app.clip.fitContain() },
    { id: 'clip.audioFadeIn', title: '音频淡入 0.5s', group: '片段', run: () => app.clip.fade('in') },
    { id: 'clip.audioFadeOut', title: '音频淡出 0.5s', group: '片段', run: () => app.clip.fade('out') },

    /* 时间线 */
    { id: 'timeline.zoomIn', title: '放大时间线', group: '时间线', key: ['mod+=', 'mod++'], run: () => app.view.zoomBy(1.25) },
    { id: 'timeline.zoomOut', title: '缩小时间线', group: '时间线', key: 'mod+-', run: () => app.view.zoomBy(0.8) },
    { id: 'timeline.fit', title: '适应时间线长度', group: '时间线', key: 'mod+0', run: () => app.view.fit() },
    { id: 'timeline.snap', title: '切换吸附', group: '时间线', key: 'n', run: () => app.timeline.toggleSnap() },
    { id: 'timeline.rippleMode', title: '切换波纹模式', group: '时间线', key: 'shift+r', run: () => app.timeline.toggleRipple() },
    { id: 'timeline.addMarker', title: '在播放头添加标记', group: '时间线', key: 'm', run: () => app.timeline.addMarker() },
    { id: 'timeline.removeMarker', title: '删除播放头处标记', group: '时间线', key: 'shift+m', run: () => app.timeline.removeMarker() },
    { id: 'timeline.setIn', title: '设置入点', group: '时间线', key: 'i', run: () => app.timeline.setInOut('in') },
    { id: 'timeline.setOut', title: '设置出点', group: '时间线', key: 'o', run: () => app.timeline.setInOut('out') },
    { id: 'timeline.clearInOut', title: '清除入出点', group: '时间线', key: 'alt+x', run: () => app.timeline.setInOut('clear') },
    { id: 'timeline.addTrackV', title: '新增视频轨', group: '时间线', key: 'alt+v', run: () => app.timeline.addTrack('video') },
    { id: 'timeline.addTrackA', title: '新增音频轨', group: '时间线', key: 'alt+a', run: () => app.timeline.addTrack('audio') },
    { id: 'timeline.packTrack', title: '同轨片段首尾相接', group: '时间线', run: () => app.timeline.packTrack() },

    /* 播放 */
    { id: 'play.toggle', title: '播放 / 暂停', group: '播放', key: 'space', run: () => s().togglePlay() },
    { id: 'play.stepBack', title: '后退一帧', group: '播放', key: ['left', 'shift+left'], run: () => app.play.step(-1) },
    { id: 'play.stepFwd', title: '前进一帧', group: '播放', key: ['right', 'shift+right'], run: () => app.play.step(1) },
    { id: 'play.start', title: '跳到开头', group: '播放', key: 'home', run: () => app.play.goStart() },
    { id: 'play.end', title: '跳到结尾', group: '播放', key: 'end', run: () => app.play.goEnd() },
    { id: 'play.prevCut', title: '上一个剪辑点', group: '播放', key: 'up', run: () => app.play.prevCut() },
    { id: 'play.nextCut', title: '下一个剪辑点', group: '播放', key: 'down', run: () => app.play.nextCut() },
    { id: 'play.loop', title: '循环播放', group: '播放', key: 'mod+l', run: () => { s().loop = !s().loop; s().emit('transport'); app.toast(s().loop ? '循环播放：开' : '循环播放：关'); } },

    /* 工具 */
    { id: 'tool.select', title: '选择工具', group: '工具', key: 'v', run: () => s().setTool('select') },
    { id: 'tool.blade', title: '剃刀工具', group: '工具', key: 'c', run: () => s().setTool('blade') },
    { id: 'tool.ripple', title: '波纹编辑工具', group: '工具', key: 'r', run: () => s().setTool('ripple') },
    { id: 'tool.hand', title: '抓手工具', group: '工具', key: 'h', run: () => s().setTool('hand') },

    /* 视图 */
    { id: 'view.palette', title: '命令面板', group: '视图', key: 'mod+k', run: () => app.view.openPalette() },
    { id: 'view.left', title: '显示/隐藏媒体区', group: '视图', key: 'mod+1', run: () => app.view.toggleLeft() },
    { id: 'view.right', title: '显示/隐藏检查器', group: '视图', key: 'mod+2', run: () => app.view.toggleRight() },
    { id: 'view.shortcuts', title: '键盘快捷键', group: '视图', key: ['?', 'shift+/'], run: () => app.view.openShortcuts() },
    { id: 'view.plugins', title: '插件管理', group: '视图', key: 'mod+,', run: () => app.view.openPlugins() },
    { id: 'view.project', title: '项目设置…', group: '视图', run: () => app.view.openProjectSettings() },
    { id: 'view.about', title: '关于 DreikanterCut', group: '视图', run: () => app.view.openAbout() },
  ];

  for (const d of defs) register(d);
  return registry;
}
