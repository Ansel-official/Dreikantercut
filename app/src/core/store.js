/**
 * 应用状态：项目、选择、播放头、工具、缩放、撤销栈。
 * 使用「快照字符串」做历史记录，简单且覆盖所有编辑路径。
 */
import { Emitter, clamp } from './util.js';
import { createProject, normalizeProject, contentEnd, clipById, projectRange, trackById } from './model.js';

const HISTORY_LIMIT = 120;

function snapshotOf(p) {
  return JSON.stringify({
    tracks: p.tracks,
    clips: p.clips,
    markers: p.markers,
    inPoint: p.inPoint,
    outPoint: p.outPoint,
    settings: p.settings,
  });
}

export class Store extends Emitter {
  constructor() {
    super();
    this.project = null;
    this.media = [];
    this.revision = 0;
    this.selection = new Set();
    this.activeTrackId = null;
    this.playhead = 0;
    this.playing = false;
    this.loop = false;
    this.tool = 'select';
    this.zoom = 46; // px / 秒
    this.scrollLeft = 0;
    this.dirty = false;
    this.status = { msg: '', level: 'info' };
    this._undo = [];
    this._redo = [];
    this._tx = null;
    this._last = 0;
    this._raf = 0;
  }

  /* ------------------------------------------------------------ 装载 ---- */

  loadProject(project, { media = [] } = {}) {
    this.project = normalizeProject(project);
    this.media = media;
    this.selection.clear();
    this.playhead = 0;
    this.playing = false;
    this._undo = [];
    this._redo = [];
    this._tx = null;
    this.activeTrackId = this.project.tracks.find((t) => t.kind === 'video')?.id || this.project.tracks[0]?.id || null;
    this.revision++;
    this.dirty = false;
    this.emit('project');
    this.emit('selection');
    this.emit('playhead', this.playhead);
    this.emit('history');
    this.emit('media');
    this.emit('change', { reason: 'load' });
  }

  newProject(name = '未命名项目') {
    this.loadProject(createProject(name));
    this.emit('status', { msg: '已新建项目', level: 'info' });
  }

  /* ------------------------------------------------------------ 历史 ---- */

  get canUndo() { return this._undo.length > 0; }
  get canRedo() { return this._redo.length > 0; }
  get undoLabel() { return this._undo.length ? this._undo[this._undo.length - 1].label : ''; }
  get redoLabel() { return this._redo.length ? this._redo[this._redo.length - 1].label : ''; }

  /** 撤销栈快照（给历史面板用）：index = 保留多少步 */
  historyEntries() {
    return this._undo.map((e, i) => ({ index: i + 1, label: e.label }));
  }

  /** 跳到历史中的某一步（0 = 回到最初） */
  gotoHistory(keep) {
    const target = clamp(Math.round(keep), 0, this._undo.length);
    let guard = 0;
    while (this._undo.length > target && guard++ < 500) this.undo();
    while (this._undo.length < target && this._redo.length && guard++ < 500) this.redo();
  }

  begin(label = '编辑') {
    if (this._tx) this.commit();
    this._tx = { label, before: snapshotOf(this.project), sel: Array.from(this.selection) };
  }

  /** 拖动过程中的实时刷新（不入历史） */
  live(reason = 'drag') {
    this.revision++;
    this.emit('change', { reason, live: true });
  }

  commit(reason = null) {
    const tx = this._tx;
    this._tx = null;
    if (!tx) {
      this.revision++;
      this.emit('change', { reason: reason || 'edit' });
      return false;
    }
    const after = snapshotOf(this.project);
    if (after === tx.before) {
      this.emit('change', { reason: reason || tx.label });
      return false;
    }
    this._undo.push({
      label: tx.label,
      before: tx.before,
      after,
      selBefore: tx.sel,
      selAfter: Array.from(this.selection),
    });
    if (this._undo.length > HISTORY_LIMIT) this._undo.shift();
    this._redo.length = 0;
    this.project.modifiedAt = Date.now();
    this.dirty = true;
    this.revision++;
    this.emit('history');
    this.emit('change', { reason: tx.label });
    this.emit('dirty', true);
    return true;
  }

  /** 放弃当前事务，恢复到 begin 前的状态 */
  cancel() {
    const tx = this._tx;
    this._tx = null;
    if (!tx) return;
    this._applySnapshot(tx.before, tx.sel);
    this.revision++;
    this.emit('change', { reason: 'cancel' });
  }

  _applySnapshot(str, sel) {
    const s = JSON.parse(str);
    const p = this.project;
    p.tracks = s.tracks;
    p.clips = s.clips;
    p.markers = s.markers;
    p.inPoint = s.inPoint;
    p.outPoint = s.outPoint;
    p.settings = s.settings;
    this.selection = new Set((sel || []).filter((id) => clipById(p, id)));
    this.revision++;
    this.emit('selection');
  }

  undo() {
    const e = this._undo.pop();
    if (!e) return;
    const current = snapshotOf(this.project);
    this._applySnapshot(e.before, e.selBefore);
    this._redo.push({ ...e, after: current, selAfter: Array.from(this.selection) });
    this.dirty = true;
    this.emit('history');
    this.emit('change', { reason: 'undo:' + e.label });
    this.emit('status', { msg: `已撤销：${e.label}`, level: 'info' });
  }

  redo() {
    const e = this._redo.pop();
    if (!e) return;
    const current = snapshotOf(this.project);
    this._applySnapshot(e.after, e.selAfter);
    this._undo.push({ ...e, before: current, selBefore: Array.from(this.selection) });
    this.dirty = true;
    this.emit('history');
    this.emit('change', { reason: 'redo:' + e.label });
    this.emit('status', { msg: `已重做：${e.label}`, level: 'info' });
  }

  /* ---------------------------------------------------------- 选择集 ---- */

  select(ids, mode = 'set') {
    const arr = Array.isArray(ids) ? ids : ids ? [ids] : [];
    if (mode === 'set') this.selection = new Set(arr);
    else if (mode === 'add') arr.forEach((id) => this.selection.add(id));
    else if (mode === 'remove') arr.forEach((id) => this.selection.delete(id));
    else if (mode === 'toggle') arr.forEach((id) => (this.selection.has(id) ? this.selection.delete(id) : this.selection.add(id)));
    // 清理已不存在的片段
    for (const id of Array.from(this.selection)) if (!clipById(this.project, id)) this.selection.delete(id);
    const first = this.selectedClips()[0];
    if (first) this.activeTrackId = first.trackId;
    this.emit('selection');
  }

  isSelected(id) { return this.selection.has(id); }

  selectedClips() {
    return this.project.clips.filter((c) => this.selection.has(c.id)).sort((a, b) => a.start - b.start);
  }

  clearSelection() { this.select([]); }

  selectAll() { this.select(this.project.clips.map((c) => c.id)); }

  setActiveTrack(id) {
    if (this.activeTrackId === id) return;
    this.activeTrackId = id;
    this.emit('ui');
  }

  /* -------------------------------------------------------- 播放头等 ---- */

  setPlayhead(t, { silent = false } = {}) {
    const end = Math.max(contentEnd(this.project), 1);
    const v = clamp(t, 0, Math.max(end, 0.001));
    if (Math.abs(v - this.playhead) < 1e-9) return;
    this.playhead = v;
    if (!silent) this.emit('playhead', this.playhead);
  }

  seekBy(d) { this.setPlayhead(this.playhead + d); }

  play() {
    if (this.playing) return;
    const range = projectRange(this.project);
    if (range.end <= 0.001) {
      this.emit('status', { msg: '时间线为空，先导入素材', level: 'warn' });
      return;
    }
    if (this.playhead >= range.end - 0.02) this.setPlayhead(range.start);
    this.playing = true;
    this._last = performance.now();
    this.emit('transport');
    this._startClock();
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    this.emit('transport');
  }

  togglePlay() { this.playing ? this.pause() : this.play(); }

  _startClock() {
    cancelAnimationFrame(this._raf);
    const step = (now) => {
      if (!this.playing) return;
      const dt = Math.min(0.25, (now - this._last) / 1000);
      this._last = now;
      const range = projectRange(this.project);
      let t = this.playhead + dt;
      if (t >= range.end) {
        if (this.loop && range.end > range.start) {
          t = range.start;
          this.playhead = t;
          this.emit('playhead', t);
          this.emit('loop');
        } else {
          this.playhead = range.end;
          this.emit('playhead', this.playhead);
          this.pause();
          this.emit('ended');
          return;
        }
      } else {
        this.playhead = t;
        this.emit('playhead', t);
      }
      this.emit('frame', t);
      this._raf = requestAnimationFrame(step);
    };
    this._raf = requestAnimationFrame(step);
  }

  /* ------------------------------------------------------------- 视图 ---- */

  setTool(tool) {
    if (this.tool === tool) return;
    this.tool = tool;
    this.emit('ui');
  }

  setZoom(z, anchor = null) {
    const next = clamp(z, 2, 900);
    if (Math.abs(next - this.zoom) < 0.01) return;
    this.zoom = next;
    this.emit('zoom', { anchor });
  }

  setStatus(msg, level = 'info') {
    this.status = { msg, level };
    this.emit('status', this.status);
  }

  touchProject() {
    this.revision++;
    this.project.modifiedAt = Date.now();
    this.emit('change', { reason: 'touch' });
  }

  track(id) { return trackById(this.project, id); }
  clip(id) { return clipById(this.project, id); }
}
