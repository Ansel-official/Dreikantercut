/**
 * 时间线：多轨、拖拽、裁剪、分割、吸附、缩放、标尺、标记。
 * 片段用 DOM（可复用、便于样式与命中），标尺用 sticky 画布按视口重绘。
 */
import { h, clamp, fmtTC, fmtDur, rafThrottle } from '../core/util.js';
import { icon } from '../core/icons.js';
import {
  clipsOf, clipById, contentEnd, trackById, clipDisplayName, projectRange,
} from '../core/model.js';
import * as ops from '../core/ops.js';
import { contextMenu, promptDialog, toast } from './widgets.js';

const RULER_H = 28;
const HANDLE = 8;
const SNAP_PX = 8;
const MIN_DUR = 1 / 60;

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];

export class Timeline {
  constructor(app) {
    this.app = app;
    this.store = app.store;
    this.zoom = app.store.zoom;
    this.headW = 150;
    this.contentW = 1200;
    this.clipEls = new Map();
    this.drag = null;
    this._lastTrackSig = '';
    this._rulerQueued = 0;
    this._drawRulerNow = rafThrottle(() => this.drawRuler());
  }

  /* ------------------------------------------------------------ 挂载 ---- */

  mount(host) {
    this.el = h('div', { class: 'tl' });
    this.bar = this.buildBar();
    this.scroller = h('div', { class: 'tl-scroll' });
    this.grid = h('div', { class: 'tl-grid' });
    this.rulerRow = h('div', { class: 'tl-ruler-row' });
    this.corner = h('div', { class: 'ruler-corner' });
    this.cornerTc = h('span', { class: 'tc mono' }, '00:00:00');
    this.cornerFps = h('span', { class: 'tc mono', style: { color: 'var(--tx-4)' } }, '30p');
    this.corner.append(this.cornerTc, this.cornerFps);
    this.rulerWrap = h('div', { class: 'ruler-canvas-wrap' });
    this.canvas = h('canvas');
    this.rulerWrap.append(this.canvas);
    this.rulerRow.append(this.corner, this.rulerWrap);

    this.rows = h('div', { class: 'tl-rows' });
    this.playheadEl = h('div', { class: 'playhead' });
    this.rangeEl = h('div', { class: 'range-ov', style: { display: 'none' } });
    this.dropCursor = h('div', { class: 'tl-dropcursor' });
    this.rows.append(this.playheadEl, this.rangeEl, this.dropCursor);

    this.grid.append(this.rulerRow, this.rows);
    this.scroller.append(this.grid);
    this.el.append(this.bar, this.scroller);
    host.append(this.el);

    this.bindStore();
    this.bindDom();
    this.refreshTransport();
    this.hardRender();

    this._layoutQueued = rafThrottle(() => this.layout());
    this.ro = new ResizeObserver(() => { this._layoutQueued(); this._drawRulerNow(); });
    this.ro.observe(this.scroller);
  }

  bindStore() {
    const s = this.store;
    s.on('project', () => { this._lastTrackSig = ''; this.hardRender(); });
    s.on('change', () => this.render());
    s.on('selection', () => this.render());
    s.on('zoom', () => { this.zoom = s.zoom; this.layout(); this.render(); });
    s.on('playhead', () => this.updatePlayhead());
    s.on('transport', () => this.refreshTransport());
    s.on('media', () => this.render());
    s.on('ui', () => this.refreshToolbar());
    this.zoom = s.zoom;
  }

  /* ------------------------------------------------------------ 工具栏 ---- */

  buildBar() {
    const bar = h('div', { class: 'tl-bar' });
    this.toolBtns = new Map();
    const tools = [
      ['select', 'select', 'V', '选择工具 V'],
      ['blade', 'blade', 'C', '剃刀工具 C'],
      ['ripple', 'ripple', 'R', '波纹工具 R'],
      ['hand', 'hand', 'H', '抓手工具 H'],
    ];
    for (const [id, ic, key, title] of tools) {
      const b = h('button', { class: 'tl-tool', title: `${title}`, onclick: () => this.store.setTool(id) }, icon(ic, 14));
      this.toolBtns.set(id, b);
      bar.append(b);
    }
    bar.append(h('div', { class: 'sep' }));

    this.snapBtn = h('button', { class: 'tl-tool', title: '吸附 (N)', onclick: () => this.toggleSnap() }, icon('magnet', 14));
    this.rippleBtn = h('button', { class: 'tl-tool', title: '波纹模式 (Shift+R)', onclick: () => this.toggleRipple() }, icon('link', 14));
    bar.append(this.snapBtn, this.rippleBtn, h('div', { class: 'sep' }));

    bar.append(
      h('button', { class: 'tl-tool', title: '在播放头添加标记 (M)', onclick: () => this.addMarker() }, icon('marker', 14)),
      h('button', { class: 'tl-tool', title: '设置入点 (I)', onclick: () => this.setInOut('in') }, icon('start', 12)),
      h('button', { class: 'tl-tool', title: '设置出点 (O)', onclick: () => this.setInOut('out') }, icon('end', 12)),
      h('div', { class: 'sep' }),
      h('button', { class: 'btn ghost small', title: '新增视频轨 (Alt+V)', onclick: () => this.addTrack('video') }, '+V'),
      h('button', { class: 'btn ghost small', title: '新增音频轨 (Alt+A)', onclick: () => this.addTrack('audio') }, '+A'),
      h('div', { class: 'grow' }),
    );

    this.tcDisplay = h('div', { class: 'mono', style: { fontSize: '11px', color: 'var(--tx-1)', letterSpacing: '0.02em', cursor: 'pointer' }, title: '点击定位到时间' }, '00:00:00:00');
    this.tcDisplay.addEventListener('click', async () => {
      const v = await promptDialog({ title: '定位到时间', label: '时间码 HH:MM:SS:FF', value: fmtTC(this.store.playhead, this.store.project.fps) });
      if (v) {
        const parts = v.split(':').map(Number);
        let t = 0;
        if (parts.length === 4) t = parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / this.store.project.fps;
        else if (parts.length === 3) t = parts[0] * 3600 + parts[1] * 60 + parts[2];
        else if (parts.length === 2) t = parts[0] * 60 + parts[1];
        else t = parseFloat(v) || 0;
        this.store.setPlayhead(t);
      }
    });
    bar.append(this.tcDisplay);

    const zoomWrap = h('div', { style: { display: 'flex', alignItems: 'center', gap: '2px', marginLeft: '6px' } });
    zoomWrap.append(
      h('button', { class: 'tl-tool', title: '缩小 (Ctrl+-)', onclick: () => this.zoomBy(0.8) }, icon('minus', 12)),
    );
    this.zoomSlider = h('input', {
      type: 'range', class: 'slider tl-zoom', min: 0, max: 100, step: 1, value: String(this._zoomToSlider(this.zoom)),
      title: '时间线缩放',
    });
    this.zoomSlider.addEventListener('input', () => {
      const z = this._sliderToZoom(parseFloat(this.zoomSlider.value));
      this.setZoomAtCenter(z);
    });
    zoomWrap.append(this.zoomSlider);
    zoomWrap.append(
      h('button', { class: 'tl-tool', title: '放大 (Ctrl+=)', onclick: () => this.zoomBy(1.25) }, icon('plus', 12)),
      h('button', { class: 'tl-tool', title: '适应长度 (Ctrl+0)', onclick: () => this.fit() }, icon('fullscreen', 13)),
    );
    bar.append(zoomWrap);
    return bar;
  }

  _zoomToSlider(z) { return clamp((Math.log(z / 2) / Math.log(450)) * 100, 0, 100); }
  _sliderToZoom(v) { return 2 * Math.pow(450, clamp(v, 0, 100) / 100); }

  refreshToolbar() {
    if (!this.toolBtns) return;
    for (const [id, b] of this.toolBtns) b.classList.toggle('on', this.store.tool === id);
    const st = this.store.project?.settings || {};
    this.snapBtn.classList.toggle('on', !!st.snap);
    this.rippleBtn.classList.toggle('on', !!st.ripple);
  }

  refreshTransport() {
    if (!this.tcDisplay) return;
    const p = this.store.project;
    this.tcDisplay.textContent = fmtTC(this.store.playhead, p.fps);
    this.cornerTc.textContent = fmtTC(contentEnd(p), p.fps, false);
    this.cornerFps.textContent = `${Math.round(p.fps)}p`;
    const z = this._zoomToSlider(this.zoom);
    if (this.zoomSlider && Math.abs(parseFloat(this.zoomSlider.value) - z) > 0.5) this.zoomSlider.value = String(z);
  }

  /* ------------------------------------------------------------ 布局 ---- */

  layout() {
    const p = this.store.project;
    const dur = Math.max(contentEnd(p), 6);
    const viewW = Math.max(360, this.scroller.clientWidth);
    const cs = getComputedStyle(this.el);
    const hw = parseFloat(cs.getPropertyValue('--head-w'));
    this.headW = isNaN(hw) ? 150 : hw;
    this.contentW = Math.max(viewW - this.headW, dur * this.zoom + 320);
    this.grid.style.width = `${this.headW + this.contentW}px`;
    this.rulerWrap.style.width = `${Math.max(80, viewW - this.headW)}px`;
    const step = this.pickStep().step;
    for (const row of this.rows.querySelectorAll('.track-row')) {
      const lane = row.querySelector('.tlane');
      if (lane) {
        lane.style.width = `${this.contentW}px`;
        lane.style.setProperty('--grid-step', `${Math.max(8, step * this.zoom)}px`);
      }
    }
    this.drawRuler();
    this.updatePlayhead();
  }

  pickStep() {
    for (const s of STEPS) {
      if (s * this.zoom >= 64) return { step: s, minor: s / 5 };
    }
    return { step: 3600, minor: 600 };
  }

  /* ------------------------------------------------------------ 渲染 ---- */

  hardRender() {
    this.buildTracks();
    this.layout();
    this.render();
    this.refreshToolbar();
    this.refreshTransport();
  }

  buildTracks() {
    const p = this.store.project;
    const sig = p.tracks.map((t) => `${t.id}:${t.height}:${t.name}:${t.label}:${t.kind}:${t.hidden ? 1 : 0}${t.muted ? 1 : 0}${t.solo ? 1 : 0}${t.locked ? 1 : 0}`).join('|')
      + '|' + this.store.activeTrackId;
    if (sig === this._lastTrackSig) return;
    this._lastTrackSig = sig;
    for (const row of Array.from(this.rows.querySelectorAll('.track-row'))) row.remove();
    for (const track of p.tracks) {
      const row = h('div', {
        class: `track-row ${track.kind}${track.locked ? ' locked' : ''}`,
        style: { height: `${track.height}px` },
        'data-track': track.id,
      });
      if (track.id === this.store.activeTrackId) row.style.boxShadow = 'inset 2px 0 0 var(--accent)';
      const head = this.buildHead(track, row);
      const lane = h('div', { class: 'tlane', 'data-track': track.id, style: { width: `${this.contentW}px` } });
      row.append(head, lane);
      this.rows.appendChild(row);
    }
  }

  buildHead(track, row) {
    const s = this.store;
    const head = h('div', { class: 'thead' });
    const name = h('span', { class: 'tname' }, track.name);
    const label = h('span', { class: 'tlabel', title: '双击重命名轨道' }, track.label || '');
    label.addEventListener('dblclick', async (e) => {
      e.stopPropagation();
      const v = await promptDialog({ title: '轨道名称', label: '备注名', value: track.label || '' });
      if (v != null) { track.label = v; this._lastTrackSig = ''; this.buildTracks(); this.layout(); }
    });
    const mk = (iconName, on, title, fn, extraCls = '') => {
      const b = h('button', { class: `th-btn ${extraCls} ${on ? 'on' : ''}`, title }, icon(iconName, 11));
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      return b;
    };
    head.append(name, label);
    if (track.kind === 'video') {
      head.append(mk(track.hidden ? 'eyeOff' : 'eye', !track.hidden, track.hidden ? '显示画面' : '隐藏画面', () => ops.setTrackFlag(s, track.id, 'hidden', !track.hidden)));
    }
    head.append(
      mk(track.muted ? 'mute' : 'volume', track.muted, track.muted ? '取消静音' : '静音', () => ops.setTrackFlag(s, track.id, 'muted', !track.muted), 'warn'),
      mk('solo', track.solo, '独奏', () => ops.setTrackFlag(s, track.id, 'solo', !track.solo), 'solo'),
      mk(track.locked ? 'lock' : 'unlock', track.locked, track.locked ? '解锁轨道' : '锁定轨道', () => ops.setTrackFlag(s, track.id, 'locked', !track.locked)),
    );
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      s.setActiveTrack(track.id);
    });
    head.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      contextMenu([
        { label: '重命名轨道…', icon: 'text', onClick: async () => {
          const v = await promptDialog({ title: '轨道名称', label: '备注名', value: track.label || '' });
          if (v != null) { track.label = v; this._lastTrackSig = ''; this.buildTracks(); this.layout(); }
        } },
        { label: '清空该轨道', icon: 'trash', onClick: () => {
          const ids = clipsOf(s.project, track.id).map((c) => c.id);
          if (ids.length) ops.deleteClips(s, ids, { ripple: false });
        } },
        { label: '删除轨道', icon: 'close', onClick: () => {
          if (ops.removeTrack(s, track.id)) this._lastTrackSig = '';
        } },
      ], e.clientX, e.clientY);
    });
    return head;
  }

  render() {
    if (!this.store.project) return;
    this.buildTracks();
    this.renderClips();
    this.updatePlayhead();
    this._drawRulerNow();
    this.refreshTransport();
  }

  renderClips() {
    const p = this.store.project;
    const zoom = this.zoom;
    const seen = new Set();
    for (const track of p.tracks) {
      const row = this.rows.querySelector(`.track-row[data-track="${track.id}"]`);
      if (!row) continue;
      const lane = row.querySelector('.tlane');
      for (const clip of clipsOf(p, track.id)) {
        seen.add(clip.id);
        let el = this.clipEls.get(clip.id);
        if (!el) {
          el = this.createClipEl(clip);
          this.clipEls.set(clip.id, el);
        }
        if (el.parentElement !== lane) lane.appendChild(el);
        this.updateClipEl(el, clip, p, zoom);
      }
    }
    for (const [id, el] of Array.from(this.clipEls)) {
      if (!seen.has(id)) { el.remove(); this.clipEls.delete(id); }
    }
  }

  createClipEl(clip) {
    const el = h('div', { class: 'clip', 'data-id': clip.id });
    const parts = {
      strip: h('div', { class: 'clip-strip' }),
      wave: h('canvas', { class: 'clip-canvas' }),
      tint: h('div', { class: 'clip-tint' }),
      fadeIn: h('div', { class: 'fade in', style: { left: '0' } }),
      fadeOut: h('div', { class: 'fade out', style: { right: '0' } }),
      trans: h('div', { class: 'trans-badge', style: { left: '0', display: 'none' } }),
      label: h('div', { class: 'clip-label' }),
      info: h('div', { class: 'clip-info' }),
      badges: h('div', { class: 'clip-badges' }),
      kf: h('div', { class: 'kf-row' }),
      hl: h('div', { class: 'h l', title: '拖动裁剪入点' }),
      hr: h('div', { class: 'h r', title: '拖动裁剪出点' }),
    };
    el._parts = parts;
    el.append(parts.strip, parts.wave, parts.tint, parts.fadeIn, parts.fadeOut, parts.trans, parts.label, parts.info, parts.badges, parts.kf, parts.hl, parts.hr);
    return el;
  }

  updateClipEl(el, clip, project, zoom) {
    const parts = el._parts;
    const selected = this.store.selection.has(clip.id);
    el.className = `clip ${clip.kind}${selected ? ' selected' : ''}`;
    el.style.left = `${clip.start * zoom}px`;
    el.style.width = `${Math.max(3, clip.duration * zoom)}px`;
    const track = trackById(project, clip.trackId);
    const hpx = (track?.height || 64) - 6;
    el.style.top = '3px';
    el.style.height = `${hpx}px`;

    parts.label.textContent = clipDisplayName(clip, project.media);
    const bits = [];
    if (Math.abs((clip.speed || 1) - 1) > 0.01) bits.push(`${(clip.speed || 1).toFixed(2)}x`);
    if ((clip.effects || []).some((f) => f.enabled !== false)) bits.push(`FX${clip.effects.filter((f) => f.enabled !== false).length}`);
    if (clip.transitionIn) bits.push('TR');
    if (clip.muted) bits.push('M');
    parts.info.textContent = `${fmtDur(clip.duration)}${bits.length ? ' · ' + bits.join(' ') : ''}`;
    parts.badges.replaceChildren(...bits.slice(0, 3).map((b) => h('span', {}, b)));

    // 淡入淡出
    const hasAudio = clip.kind === 'audio' || clip.kind === 'video';
    if (hasAudio && clip.fadeIn > 0) {
      parts.fadeIn.style.display = '';
      parts.fadeIn.style.width = `${Math.min(100, (clip.fadeIn / clip.duration) * 100)}%`;
    } else parts.fadeIn.style.display = 'none';
    if (hasAudio && clip.fadeOut > 0) {
      parts.fadeOut.style.display = '';
      parts.fadeOut.style.width = `${Math.min(100, (clip.fadeOut / clip.duration) * 100)}%`;
    } else parts.fadeOut.style.display = 'none';

    // 转场标记
    if (clip.transitionIn && clip.transitionIn.duration > 0) {
      parts.trans.style.display = '';
      parts.trans.style.width = `${Math.min(clip.duration * zoom, clip.transitionIn.duration * zoom)}px`;
    } else parts.trans.style.display = 'none';

    // 内容：影片条 / 波形
    const item = clip.mediaId ? this.app.pool.get(clip.mediaId) : null;
    const wPx = Math.max(3, clip.duration * zoom);
    if (clip.kind === 'video' || clip.kind === 'image') {
      parts.wave.style.display = 'none';
      parts.strip.style.display = '';
      if (item) {
        if (item.kind === 'video' && !item.thumbs) this.app.pool.ensureThumbs(item);
        this.drawStrip(parts.strip, item, clip, wPx, hpx);
      } else {
        parts.strip.replaceChildren();
      }
    } else if (clip.kind === 'audio') {
      parts.strip.replaceChildren();
      parts.strip.style.display = 'none';
      parts.wave.style.display = '';
      this.drawWave(parts.wave, item, clip, wPx, hpx);
    } else {
      parts.strip.replaceChildren();
      parts.strip.style.display = 'none';
      parts.wave.style.display = 'none';
    }

    // 关键帧点
    const kfTimes = new Set();
    for (const path in clip.kf || {}) for (const k of clip.kf[path]) kfTimes.add(Math.round(k.t * 100) / 100);
    if (kfTimes.size) {
      parts.kf.style.display = '';
      const dots = Array.from(kfTimes).sort((a, b) => a - b).map((t) => {
        const d = h('div', { class: 'kf-dot' });
        d.style.left = `${clamp(t * zoom, 0, wPx - 4)}px`;
        return d;
      });
      parts.kf.replaceChildren(...dots);
    } else {
      parts.kf.style.display = 'none';
      parts.kf.replaceChildren();
    }
  }

  drawStrip(strip, item, clip, wPx, hpx) {
    const thumbs = (item.thumbs && item.thumbs.length) ? item.thumbs : (item.thumb ? [item.thumb] : []);
    if (!thumbs.length) { strip.replaceChildren(); strip._key = ''; return; }
    const imgW = Math.max(20, Math.round((hpx * 16) / 9));
    const count = Math.min(40, Math.max(1, Math.ceil(wPx / imgW)));
    const key = `${count}:${imgW}:${thumbs.length}:${Math.round(clip.inPoint * 10)}`;
    if (strip._key === key) return;
    strip._key = key;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const img = new Image();
      img.decoding = 'async';
      img.src = thumbs[Math.floor((i / count) * thumbs.length) % thumbs.length];
      img.style.width = `${imgW}px`;
      img.style.height = '100%';
      img.style.objectFit = 'cover';
      img.style.flex = '0 0 auto';
      frag.append(img);
    }
    strip.replaceChildren(frag);
  }

  drawWave(canvas, item, clip, wPx, hpx) {
    const key = `${Math.round(wPx)}x${Math.round(hpx)}:${item?.id || ''}:${clip.inPoint.toFixed(2)}:${clip.duration.toFixed(2)}:${clip.speed}`;
    if (canvas._key === key) return;
    canvas._key = key;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(wPx));
    const hgt = Math.max(4, Math.round(hpx));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const peaks = item?.peaks;
    if (!peaks || !peaks.length) {
      ctx.strokeStyle = 'rgba(140,200,175,.28)';
      ctx.beginPath();
      ctx.moveTo(0, hgt / 2);
      ctx.lineTo(w, hgt / 2);
      ctx.stroke();
      return;
    }
    const mediaDur = Math.max(0.01, item.duration || 1);
    const mid = hgt / 2;
    const amp = hgt / 2 - 1;
    ctx.fillStyle = 'rgba(120,205,170,.62)';
    const stepPx = 1;
    for (let x = 0; x < w; x += stepPx) {
      const st = clip.inPoint + (x / Math.max(1, w)) * clip.duration * (clip.speed || 1);
      const idx = clamp(Math.floor((st / mediaDur) * peaks.length), 0, peaks.length - 1);
      const v = peaks[idx] * amp;
      ctx.fillRect(x, mid - v, stepPx, Math.max(1, v * 2));
    }
  }

  /* ------------------------------------------------------------ 标尺 ---- */

  drawRuler() {
    if (!this.canvas || !this.store.project) return;
    const wrapW = this.rulerWrap.clientWidth || 400;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(40, Math.round(wrapW));
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== RULER_H * dpr) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = RULER_H * dpr;
      this.canvas.style.width = `${w}px`;
    }
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, RULER_H);
    ctx.fillStyle = '#111316';
    ctx.fillRect(0, 0, w, RULER_H);

    const zoom = this.zoom;
    const sl = this.scroller.scrollLeft;
    const p = this.store.project;
    const fps = p.fps;

    // 入出点区域
    const r = projectRange(p);
    if (p.inPoint != null || p.outPoint != null) {
      const x0 = p.inPoint == null ? 0 : p.inPoint * zoom - sl;
      const x1 = p.outPoint == null ? (contentEnd(p) * zoom - sl) : p.outPoint * zoom - sl;
      ctx.fillStyle = 'rgba(227,163,60,.10)';
      ctx.fillRect(Math.max(0, x0), 0, Math.max(0, x1 - Math.max(0, x0)), RULER_H);
      void r;
    }

    const { step, minor } = this.pickStep();
    const t0 = Math.max(0, Math.floor((sl / zoom) / step) * step);
    const t1 = (sl + w) / zoom;

    // 次刻度
    ctx.strokeStyle = '#22262a';
    ctx.beginPath();
    for (let t = Math.floor(t0 / minor) * minor; t <= t1; t += minor) {
      const x = Math.round(t * zoom - sl) + 0.5;
      if (x < 0 || x > w) continue;
      ctx.moveTo(x, RULER_H - 4);
      ctx.lineTo(x, RULER_H);
    }
    ctx.stroke();

    // 主刻度与文字
    ctx.strokeStyle = '#343a40';
    ctx.fillStyle = '#6a7178';
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.textBaseline = 'top';
    ctx.beginPath();
    for (let t = t0; t <= t1 + step; t += step) {
      const x = Math.round(t * zoom - sl) + 0.5;
      if (x < -60 || x > w + 60) continue;
      ctx.moveTo(x, RULER_H - 9);
      ctx.lineTo(x, RULER_H);
      const label = step < 1 ? fmtTC(t, fps, true) : fmtTC(t, fps, false);
      ctx.fillText(label, x + 4, 5);
    }
    ctx.stroke();

    // 标记
    for (const m of p.markers) {
      const x = m.t * zoom - sl;
      if (x < -6 || x > w + 6) continue;
      ctx.fillStyle = m.color || '#5b8fb9';
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 7, 0);
      ctx.lineTo(x + 3.5, 6);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(x, 0, 1, RULER_H);
    }

    // 播放头
    const px = this.store.playhead * zoom - sl;
    if (px >= -6 && px <= w + 6) {
      ctx.fillStyle = '#e3a33c';
      ctx.fillRect(Math.round(px), 0, 1, RULER_H);
      ctx.beginPath();
      ctx.moveTo(px - 4, 0);
      ctx.lineTo(px + 4, 0);
      ctx.lineTo(px, 7);
      ctx.closePath();
      ctx.fill();
    }
  }

  updatePlayhead() {
    if (!this.playheadEl) return;
    const x = this.headW + this.store.playhead * this.zoom;
    this.playheadEl.style.transform = `translateX(${x}px)`;
    this._drawRulerNow();
    const p = this.store.project;
    if (this.tcDisplay) this.tcDisplay.textContent = fmtTC(this.store.playhead, p.fps);
    if (this.store.playing) this.ensureVisible();
  }

  ensureVisible() {
    const sl = this.scroller.scrollLeft;
    const viewW = this.scroller.clientWidth;
    const x = this.headW + this.store.playhead * this.zoom;
    const margin = 60;
    if (x < sl + this.headW + margin || x > sl + viewW - margin) {
      this.scroller.scrollLeft = Math.max(0, x - this.headW - margin);
    }
  }

  /* ------------------------------------------------------------ 坐标 ---- */

  laneRect() {
    const lane = this.rows.querySelector('.tlane');
    if (!lane) return null;
    return lane.getBoundingClientRect();
  }

  timeAt(clientX) {
    const r = this.laneRect();
    if (!r) return 0;
    return Math.max(0, (clientX - r.left) / this.zoom);
  }

  trackAt(clientY) {
    for (const row of this.rows.querySelectorAll('.track-row')) {
      const r = row.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) return row.dataset.track;
    }
    return null;
  }

  /* ------------------------------------------------------------ 交互 ---- */

  bindDom() {
    const sc = this.scroller;

    sc.addEventListener('scroll', () => { this._drawRulerNow(); }, { passive: true });

    sc.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.setZoomAt(this.zoom * factor, e.clientX);
      } else if (e.shiftKey) {
        // 交给浏览器做垂直滚动
      } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        // 触控板横向：默认行为足够
      } else {
        e.preventDefault();
        sc.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    sc.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    sc.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    sc.addEventListener('dblclick', (e) => this.onDblClick(e));

    // 拖放导入
    sc.addEventListener('dragover', (e) => {
      if (!e.dataTransfer) return;
      const hasMedia = Array.from(e.dataTransfer.types || []).some((t) => t === 'application/x-dkc-media' || t === 'Files');
      if (!hasMedia) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      this.showDropCursor(e.clientX, e.clientY);
    });
    sc.addEventListener('dragleave', (e) => {
      if (e.target === sc) this.hideDropCursor();
    });
    sc.addEventListener('drop', (e) => {
      e.preventDefault();
      this.hideDropCursor();
      const dt = e.dataTransfer;
      if (!dt) return;
      const mediaId = dt.getData('application/x-dkc-media');
      const trackId = this.trackAt(e.clientY) || this.store.activeTrackId;
      const t = Math.max(0, this.timeAt(e.clientX));
      if (mediaId) {
        const media = this.app.pool.get(mediaId);
        if (media) {
          this.store.begin('插入素材');
          ops.addMediaClip(this.store, this.app.pool, media, { trackId, start: t });
          this.store.commit();
        }
      } else if (dt.files && dt.files.length) {
        this.app.file.importFiles(Array.from(dt.files), { trackId, start: t });
      }
    });

    // 中间键平移
    sc.addEventListener('pointerdown', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      const startX = e.clientX, startY = e.clientY;
      const sl = sc.scrollLeft, st = sc.scrollTop;
      const move = (ev) => {
        sc.scrollLeft = sl - (ev.clientX - startX);
        sc.scrollTop = st - (ev.clientY - startY);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  showDropCursor(clientX, clientY) {
    const r = this.laneRect();
    if (!r) return;
    const t = Math.max(0, (clientX - r.left) / this.zoom);
    this.dropCursor.style.display = 'block';
    this.dropCursor.style.transform = `translateX(${this.headW + t * this.zoom}px)`;
    const trackId = this.trackAt(clientY);
    for (const row of this.rows.querySelectorAll('.track-row')) {
      row.classList.toggle('drag-over', row.dataset.track === trackId);
    }
  }

  hideDropCursor() {
    this.dropCursor.style.display = 'none';
    for (const row of this.rows.querySelectorAll('.track-row')) row.classList.remove('drag-over');
  }

  onPointerDown(e) {
    if (e.button === 1) return;
    const clipEl = e.target.closest('.clip');
    const ruler = e.target.closest('.ruler-canvas-wrap');
    const lane = e.target.closest('.tlane');

    if (e.button === 2) {
      if (clipEl) {
        if (!this.store.selection.has(clipEl.dataset.id)) this.store.select([clipEl.dataset.id]);
      }
      return;
    }

    if (ruler) { this.startScrub(e); return; }
    if (clipEl) { this.startClipDrag(e, clipEl); return; }
    if (lane) {
      this.store.clearSelection();
      const t = this.timeAt(e.clientX);
      this.store.setPlayhead(t);
      this.store.setActiveTrack(lane.dataset.track);
    }
  }

  startScrub(e) {
    const s = this.store;
    const move = (ev) => {
      let t = this.timeAt(ev.clientX);
      if (s.project.settings.snap) {
        const pts = ops.snapPoints(s.project, s.playhead);
        const r = ops.snapTime(t, pts, this.zoom, 6);
        t = r.time;
      }
      s.setPlayhead(t);
    };
    move(e);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  startClipDrag(e, clipEl) {
    const s = this.store;
    let id = clipEl.dataset.id;
    let clip = clipById(s.project, id);
    if (!clip) return;
    const track = trackById(s.project, clip.trackId);
    if (track?.locked) { toast('轨道已锁定', 'warn'); return; }

    const handle = e.target.classList.contains('h') ? (e.target.classList.contains('l') ? 'trimL' : 'trimR') : null;
    const isLeftTrim = handle === 'trimL';

    // 剃刀：点击即切
    if (s.tool === 'blade' && !handle) {
      const t = this.timeAt(e.clientX);
      s.select([id]);
      const n = ops.splitAt(s, t, [id]);
      if (!n) toast('此处无法分割（位置需在片段内部）', 'warn');
      return;
    }

    // 选择
    if (e.shiftKey) s.select([id], 'toggle');
    else if (!s.selection.has(id)) s.select([id]);
    s.setActiveTrack(clip.trackId);
    if (!s.selection.has(id)) return;

    const mode = handle ? 'trim' : 'move';
    const altCopy = !!e.altKey && !handle;
    s.begin(altCopy ? '复制并移动片段' : mode === 'trim' ? '裁剪片段' : '移动片段');

    // Alt + 拖动：复制一份再拖副本，原片段留在原位
    if (altCopy) {
      const copy = ops.deepCopyClip(clip);
      copy.start = clip.start;
      clip = copy;
      id = copy.id;
      s.project.clips.push(copy);
      s.select([id]);
      s.live('复制片段');
    }

    const startX = e.clientX;
    const orig = {
      start: clip.start,
      duration: clip.duration,
      inPoint: clip.inPoint,
      trackId: clip.trackId,
      kf: JSON.parse(JSON.stringify(clip.kf || {})),
    };
    const maxDur = ops.maxSourceDuration(s.project, this.app.pool, clip);
    const exclude = new Set(s.selection);
    const points = s.project.settings.snap ? ops.snapPoints(s.project, s.playhead, exclude) : [];
    const snapOn = !!s.project.settings.snap;
    // 波纹模式：同一轨道上、原片段之后的片段跟着一起移动
    const later = (s.project.settings.ripple && mode === 'move')
      ? s.project.clips
        .filter((c) => c.trackId === clip.trackId && c.id !== clip.id && c.start >= orig.start + orig.duration - 1e-4)
        .map((c) => ({ c, start: c.start }))
      : [];
    let moved = false;

    const onMove = (ev) => {
      const dt = (ev.clientX - startX) / this.zoom;
      if (Math.abs(ev.clientX - startX) > 1) moved = true;
      if (!moved) return;
      if (mode === 'move') {
        let ns = Math.max(0, orig.start + dt);
        let snapped = false;
        if (snapOn) {
          const a = ops.snapTime(ns, points, this.zoom, SNAP_PX);
          const b = ops.snapTime(ns + orig.duration, points, this.zoom, SNAP_PX);
          if (a.snapped && (!b.snapped || Math.abs(a.time - ns) <= Math.abs(b.time - (ns + orig.duration)))) { ns = a.time; snapped = true; }
          else if (b.snapped) { ns = b.time - orig.duration; snapped = true; }
        }
        ns = Math.max(0, ns);
        clip.start = ns;
        const targetTrackId = this.trackAt(ev.clientY);
        if (targetTrackId && targetTrackId !== clip.trackId && later.length === 0) {
          const tt = trackById(s.project, targetTrackId);
          if (tt && !tt.locked && (tt.kind === 'audio') === (clip.kind === 'audio')) {
            clip.trackId = tt.id;
          }
        }
        for (const it of later) it.c.start = Math.max(0, it.start + (ns - orig.start));
        this.showSnapGuide(snapped ? ns : null);
        s.live('移动片段');
      } else if (isLeftTrim) {
        let ns = orig.start + dt;
        if (snapOn) {
          const r = ops.snapTime(ns, points, this.zoom, SNAP_PX);
          if (r.snapped) ns = r.time;
        }
        const minStart = Math.max(0, orig.start - Math.min(orig.inPoint / (clip.speed || 1), 600));
        ns = clamp(ns, minStart, orig.start + orig.duration - MIN_DUR);
        const delta = ns - orig.start;
        clip.start = ns;
        clip.duration = Math.max(MIN_DUR, orig.duration - delta);
        clip.inPoint = Math.max(0, orig.inPoint + delta * (clip.speed || 1));
        clip.kf = delta > 0 ? opsTrimKF(orig.kf, delta, orig.duration) : orig.kf;
        this.showSnapGuide(null);
        s.live('裁剪片段');
      } else {
        let ne = orig.start + orig.duration + dt;
        if (snapOn) {
          const r = ops.snapTime(ne, points, this.zoom, SNAP_PX);
          if (r.snapped) ne = r.time;
        }
        ne = clamp(ne, orig.start + MIN_DUR, orig.start + Math.min(maxDur, 1e6));
        clip.duration = Math.max(MIN_DUR, ne - orig.start);
        clip.kf = opsTrimKF(orig.kf, 0, clip.duration);
        this.showSnapGuide(null);
        s.live('裁剪片段');
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      this.showSnapGuide(null);
      if (moved) {
        ops.finalizePlacement(s.project, clip);
        s.commit(altCopy ? '复制并移动片段' : mode === 'trim' ? '裁剪片段' : later.length ? '波纹移动片段' : '移动片段');
      } else if (altCopy) {
        s.cancel(); // 只是点了一下：不留下重复片段
      } else {
        s.commit('选择');
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  showSnapGuide(t) {
    if (!this.snapGuide) {
      this.snapGuide = h('div', { class: 'snap-line' });
      this.rows.appendChild(this.snapGuide);
    }
    if (t == null) { this.snapGuide.style.display = 'none'; return; }
    this.snapGuide.style.display = 'block';
    this.snapGuide.style.transform = `translateX(${this.headW + t * this.zoom}px)`;
  }

  onContextMenu(e) {
    const clipEl = e.target.closest('.clip');
    if (!clipEl) return;
    e.preventDefault();
    const id = clipEl.dataset.id;
    if (!this.store.selection.has(id)) this.store.select([id]);
    const clip = clipById(this.store.project, id);
    const cmd = (cid) => () => this.app.runCommand(cid);
    contextMenu([
      { label: '在播放头分割', key: 'Ctrl+B', icon: 'scissors', onClick: () => this.app.edit.split() },
      { label: '复制', key: 'Ctrl+C', icon: 'copy', onClick: () => this.app.edit.copy() },
      { label: '剪切', key: 'Ctrl+X', icon: 'copy', onClick: () => this.app.edit.cut() },
      { label: '粘贴到播放头', key: 'Ctrl+V', icon: 'copy', onClick: () => this.app.edit.paste() },
      { label: '创建副本', key: 'Ctrl+D', icon: 'layers', onClick: () => this.app.edit.duplicate() },
      { sep: true },
      { label: '删除', key: 'Del', icon: 'trash', onClick: () => this.app.edit.deleteSelection(false) },
      { label: '波纹删除', key: 'Shift+Del', icon: 'trash', onClick: () => this.app.edit.deleteSelection(true) },
      { sep: true },
      { label: clip?.transitionIn ? '移除转场' : '添加交叉溶解', icon: 'transitions', onClick: () => (clip?.transitionIn ? cmd('clip.removeTransition')() : this.app.clip.addTransition()) },
      { label: '分离音频', icon: 'music', onClick: () => this.app.edit.detachAudio() },
      { sep: true },
      { label: '设置速度…', icon: 'speed', onClick: () => this.app.clip.speedDialog() },
      { label: '重置变换与裁切', icon: 'reset', onClick: () => this.app.clip.resetTransform() },
      { label: '画面填充（裁切铺满）', icon: 'crop', onClick: () => this.app.clip.fitFill() },
    ], e.clientX, e.clientY);
  }

  onDblClick(e) {
    const clipEl = e.target.closest('.clip');
    if (!clipEl) return;
    this.store.select([clipEl.dataset.id]);
    this.app.ui.inspector.focusClip?.();
  }

  /* ------------------------------------------------------------ 视图 ---- */

  setZoomAt(z, clientX) {
    const rect = this.scroller.getBoundingClientRect();
    const oldZoom = this.zoom;
    const laneX = clientX - rect.left - this.headW + this.scroller.scrollLeft;
    const t = laneX / oldZoom;
    this.store.setZoom(z);
    this.zoom = this.store.zoom;
    this.layout();
    this.render();
    const newLaneX = t * this.zoom;
    this.scroller.scrollLeft = Math.max(0, newLaneX - (clientX - rect.left - this.headW));
  }

  setZoomAtCenter(z) {
    const rect = this.scroller.getBoundingClientRect();
    this.setZoomAt(z, rect.left + this.headW + (rect.width - this.headW) / 2);
  }

  zoomBy(f) { this.setZoomAtCenter(this.zoom * f); }

  fit() {
    const p = this.store.project;
    const dur = Math.max(4, contentEnd(p));
    const viewW = Math.max(200, this.scroller.clientWidth - this.headW - 60);
    const z = clamp(viewW / dur, 2, 900);
    this.store.setZoom(z);
    this.zoom = this.store.zoom;
    this.layout();
    this.render();
    this.scroller.scrollLeft = 0;
  }

  toggleSnap() {
    const s = this.store;
    s.project.settings.snap = !s.project.settings.snap;
    s.touchProject();
    this.refreshToolbar();
    toast(s.project.settings.snap ? '吸附：开' : '吸附：关');
  }

  toggleRipple() {
    const s = this.store;
    s.project.settings.ripple = !s.project.settings.ripple;
    s.touchProject();
    this.refreshToolbar();
    toast(s.project.settings.ripple ? '波纹模式：开' : '波纹模式：关');
  }

  addMarker() { ops.addMarkerAt(this.store); }

  removeMarker() {
    const p = this.store.project;
    const m = p.markers.find((x) => Math.abs(x.t - this.store.playhead) < 0.2);
    if (!m) { toast('播放头处没有标记', 'warn'); return; }
    ops.removeMarkerAt(this.store, m.t);
  }

  setInOut(which) { ops.setInOut(this.store, which); }

  addTrack(kind) { ops.addTrack(this.store, kind); }

  packTrack() {
    const s = this.store;
    const sel = s.selectedClips();
    const trackId = sel[0]?.trackId || s.activeTrackId;
    const list = clipsOf(s.project, trackId);
    if (!list.length) { toast('该轨道没有片段', 'warn'); return; }
    s.begin('首尾相接');
    let t = list[0].start;
    for (const c of list) { c.start = t; t += c.duration; }
    s.commit();
  }

  focusPlayhead() { this.ensureVisible(); }
}

/* 裁剪时同步关键帧：把 [from, to] 区间映射到 0..duration */
function opsTrimKF(kf, from, to) {
  if (!kf || !Object.keys(kf).length) return kf;
  const out = {};
  for (const path in kf) {
    const list = kf[path];
    if (!list || !list.length) continue;
    const val = (t) => {
      if (t <= list[0].t) return list[0].v;
      if (t >= list[list.length - 1].t) return list[list.length - 1].v;
      for (let i = 0; i < list.length - 1; i++) {
        if (t >= list[i].t && t <= list[i + 1].t) {
          const u = (t - list[i].t) / Math.max(1e-6, list[i + 1].t - list[i].t);
          return list[i].v + (list[i + 1].v - list[i].v) * u;
        }
      }
      return list[list.length - 1].v;
    };
    const next = [];
    const a = val(from);
    next.push({ t: 0, v: a, e: 'linear' });
    for (const k of list) {
      if (k.t > from + 1e-4 && k.t < to - 1e-4) next.push({ t: k.t - from, v: k.v, e: k.e || 'linear' });
    }
    if (Math.abs((list[list.length - 1].t) - to) < 1e-4) next.push({ t: to - from, v: list[list.length - 1].v, e: 'linear' });
    out[path] = next;
  }
  return out;
}
