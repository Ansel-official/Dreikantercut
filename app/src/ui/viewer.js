/**
 * 监视器：合成预览、播放控制、质量档位、安全框、画布内直接拖动位置。
 */
import { h, clamp, fmtTC, fmtDur, rafThrottle } from '../core/util.js';
import { icon } from '../core/icons.js';
import { Compositor } from '../core/render.js';
import { contentEnd, projectRange, clipById } from '../core/model.js';
import { toast } from './widgets.js';

export class Viewer {
  constructor(app) {
    this.app = app;
    this.store = app.store;
    this.comp = new Compositor();
    this.dirty = true;
    this.stats = { frames: 0, last: 0, fps: 0 };
    this.showSafe = false;
  }

  mount(host) {
    this.el = h('div', { class: 'viewer-host' });
    this.el.style.cssText = 'display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--bg-0)';

    // 顶部
    this.top = h('div', { class: 'viewer-top' });
    this.tabLabel = h('span', { class: 'tab on' }, '节目');
    const spacer = h('div', { class: 'spacer' });
    this.qualitySel = h('select', { title: '预览质量', style: { height: '20px', fontSize: '10.5px' } });
    for (const [v, label] of [['1', '全分辨率'], ['0.5', '1/2'], ['0.25', '1/4'], ['0.125', '1/8']]) {
      this.qualitySel.appendChild(h('option', { value: v }, label));
    }
    this.qualitySel.value = String(this.store.project.settings.previewScale ?? 0.5);
    this.qualitySel.addEventListener('change', () => {
      this.store.project.settings.previewScale = parseFloat(this.qualitySel.value);
      this.store.touchProject();
      this.requestFit();
      this.invalidate(true);
    });
    this.safeBtn = h('button', { class: 'btn ghost small', title: '安全框 (Title/Action safe)' }, '安全框');
    this.safeBtn.addEventListener('click', () => {
      this.showSafe = !this.showSafe;
      this.safeBtn.classList.toggle('on', this.showSafe);
      this.invalidate(true);
    });
    // 画幅快捷切换（会改工程分辨率，可撤销）
    this.aspectSel = h('select', { title: '画幅比例', style: { height: '20px', fontSize: '10.5px' } });
    for (const a of [
      { v: '1920x1080', label: '16:9' },
      { v: '1080x1920', label: '9:16' },
      { v: '1080x1080', label: '1:1' },
      { v: '1080x1350', label: '4:5' },
      { v: '1920x804', label: '2.39:1' },
      { v: '2560x1440', label: '1440p' },
    ]) this.aspectSel.appendChild(h('option', { value: a.v }, a.label));
    this.aspectSel.addEventListener('change', () => {
      const [w, hh] = this.aspectSel.value.split('x').map(Number);
      const p = this.store.project;
      if (p.width === w && p.height === hh) return;
      this.store.begin('切换画幅');
      p.width = w;
      p.height = hh;
      this.store.commit();
      this.requestFit();
      this.invalidate(true);
    });
    this.fsBtn = h('button', { class: 'btn ghost small icon', title: '全屏预览 (F)' }, icon('fullscreen', 12));
    this.fsBtn.addEventListener('click', () => this.toggleFullscreen());
    this.top.append(this.tabLabel, spacer, this.aspectSel, this.qualitySel, this.safeBtn, this.fsBtn);

    // 画面
    this.stage = h('div', { class: 'viewer-stage' });
    this.frame = h('div', { class: 'viewer-frame' });
    this.canvas = h('canvas');
    this.osd = h('div', { class: 'viewer-osd' });
    this.osdL = h('span', {}, '');
    this.osdR = h('span', {}, '');
    this.osd.append(this.osdL, this.osdR);
    this.frame.append(this.canvas, this.osd);
    this.stage.append(this.frame);
    this.empty = this.buildEmpty();
    this.stage.append(this.empty);

    // 播放控制
    this.transport = h('div', { class: 'transport' });
    const mkBtn = (name, title, fn, size = 14) => {
      const b = h('button', { class: 'tp-btn', title }, icon(name, size));
      b.addEventListener('click', fn);
      return b;
    };
    this.playBtn = mkBtn('play', '播放 / 暂停 (Space)', () => this.store.togglePlay(), 16);
    this.playBtn.classList.add('play');
    this.loopBtn = mkBtn('refresh', '循环播放 (Ctrl+L)', () => {
      this.store.loop = !this.store.loop;
      this.store.emit('transport');
    }, 12);
    this.timeText = h('div', { class: 'tp-time mono' }, '00:00:00:00');
    this.durText = h('div', { class: 'tp-time mono', style: { color: 'var(--tx-3)', paddingLeft: '0' } }, '/ 00:00:00:00');
    this.meta = h('div', { class: 'tp-meta mono' }, '');
    this.transport.append(
      mkBtn('start', '跳到开头 (Home)', () => this.app.play.goStart()),
      mkBtn('prevCut', '上一个剪辑点 (↑)', () => this.app.play.prevCut()),
      mkBtn('stepBack', '上一帧 (←)', () => this.app.play.step(-1), 12),
      this.playBtn,
      mkBtn('stepFwd', '下一帧 (→)', () => this.app.play.step(1), 12),
      mkBtn('nextCut', '下一个剪辑点 (↓)', () => this.app.play.nextCut()),
      mkBtn('end', '跳到结尾 (End)', () => this.app.play.goEnd()),
      this.timeText,
      this.durText,
      this.loopBtn,
      h('div', { class: 'tp-spacer' }),
      this.meta,
    );

    this.el.append(this.top, this.stage, this.transport);
    host.append(this.el);

    this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.bind();
    this.requestFit();
    this.ro = new ResizeObserver(() => this.requestFit());
    this.ro.observe(this.stage);
    this.startLoop();
  }

  buildEmpty() {
    const box = h('div', { class: 'viewer-empty' });
    box.append(
      h('div', { class: 'vh-title' }, '时间线是空的'),
      h('div', { class: 'vh-sub' },
        '把视频 / 图片拖到这里，或按 ',
        h('span', { class: 'k' }, 'Ctrl+I'),
        ' 导入素材；拖到下方时间线开始剪辑。'),
    );
    const btn = h('button', { class: 'btn primary', style: { marginTop: '8px' } }, '导入素材');
    btn.addEventListener('click', () => this.app.file.importMedia());
    box.append(btn);
    return box;
  }

  /* ------------------------------------------------------------ 绑定 ---- */

  bind() {
    const s = this.store;
    s.on('playhead', () => this.onTimeChange());
    s.on('frame', () => { this.onTimeChange(); });
    s.on('mediaready', () => this.invalidate(true));
    s.on('transport', () => this.onTransport());
    s.on('change', () => this.invalidate(true));
    s.on('project', () => {
      this.qualitySel.value = String(s.project.settings.previewScale ?? 0.5);
      this.syncAspect();
      this.requestFit();
      this.invalidate(true);
    });
    s.on('change', () => { this.syncAspect(); this.invalidate(true); });
    s.on('selection', () => this.invalidate());

    // 画面内拖动：移动选中片段的画面位置
    let drag = null;
    this.frame.addEventListener('pointerdown', (e) => {
      const sel = s.selectedClips();
      if (sel.length !== 1) return;
      const project = s.project;
      const rect = this.frame.getBoundingClientRect();
      const scale = project.width / rect.width;
      drag = {
        clip: sel[0],
        sx: e.clientX,
        sy: e.clientY,
        ox: sel[0].transform.x || 0,
        oy: sel[0].transform.y || 0,
        scale,
        moved: false,
      };
      this.frame.setPointerCapture(e.pointerId);
      s.begin('移动画面');
    });
    this.frame.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = (e.clientX - drag.sx) * drag.scale;
      const dy = (e.clientY - drag.sy) * drag.scale;
      if (Math.abs(dx) + Math.abs(dy) > 0.5) drag.moved = true;
      if (!drag.moved) return;
      drag.clip.transform.x = Math.round(drag.ox + dx);
      drag.clip.transform.y = Math.round(drag.oy + dy);
      s.live('移动画面');
      this.invalidate(true);
    });
    const endDrag = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.moved) s.commit('移动画面');
      else s.cancel();
    };
    this.frame.addEventListener('pointerup', endDrag);
    this.frame.addEventListener('pointercancel', endDrag);
  }

  onTimeChange() {
    const s = this.store;
    this.app.pool.sync(s.playhead, s.playing);
    this.invalidate();
  }

  syncAspect() {
    if (!this.aspectSel) return;
    const p = this.store.project;
    const key = `${p.width}x${p.height}`;
    if (this.aspectSel.value !== key) {
      const opt = Array.from(this.aspectSel.options).find((o) => o.value === key);
      if (opt) this.aspectSel.value = key;
    }
  }

  onTransport() {
    const s = this.store;
    this.playBtn.replaceChildren(icon(s.playing ? 'pause' : 'play', 16));
    this.loopBtn.classList.toggle('on', !!s.loop);
    if (!s.playing) this.app.pool.pauseAll();
    this.invalidate(true);
  }

  invalidate(full = false) {
    this.dirty = true;
    if (full) this.forceFull = true;
  }

  requestFit = rafThrottle(() => this.fitCanvas());

  fitCanvas() {
    const p = this.store.project;
    if (!p) return;
    const r = this.stage.getBoundingClientRect();
    const availW = Math.max(80, r.width - 24);
    const availH = Math.max(60, r.height - 24);
    const ar = p.width / p.height;
    let w = availW;
    let hgt = w / ar;
    if (hgt > availH) { hgt = availH; w = hgt * ar; }
    this.frame.style.width = `${Math.round(w)}px`;
    this.frame.style.height = `${Math.round(hgt)}px`;
    this.invalidate(true);
  }

  startLoop() {
    const tick = () => {
      const s = this.store;
      if (s.playing) {
        // 播放时每帧都画
        this.dirty = true;
      }
      if (this.dirty) {
        this.dirty = false;
        try { this.draw(); } catch (e) { console.error('[viewer]', e); }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  draw() {
    const p = this.store.project;
    if (!p) return;
    const q = clamp(p.settings.previewScale ?? 0.5, 0.1, 1);
    this.comp.resize(p, q);
    if (this.canvas.width !== this.comp.W || this.canvas.height !== this.comp.H) {
      this.canvas.width = this.comp.W;
      this.canvas.height = this.comp.H;
    }
    const t0 = performance.now();
    this.comp.render(this.ctx, {
      project: p,
      time: this.store.playhead,
      frameFor: (id, st, clip) => this.app.pool.frameFor(id, st, clip),
      showPlaceholder: true,
    });
    if (this.showSafe) this.drawSafe();
    this.updateEmptyState();
    this.updateOsd();
    const dt = performance.now() - t0;
    this.stats.frames++;
    const now = performance.now();
    if (now - this.stats.last > 500) {
      this.stats.fps = Math.round((this.stats.frames * 1000) / (now - this.stats.last));
      this.stats.frames = 0;
      this.stats.last = now;
      this.updateMeta(dt);
    }
  }

  drawSafe() {
    const ctx = this.ctx;
    const W = this.canvas.width, H = this.canvas.height;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.32)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(W * 0.05, H * 0.05, W * 0.9, H * 0.9);
    ctx.strokeRect(W * 0.1, H * 0.1, W * 0.8, H * 0.8);
    ctx.setLineDash([]);
    // 中心十字
    ctx.strokeStyle = 'rgba(255,255,255,.18)';
    ctx.beginPath();
    ctx.moveTo(W / 2, H / 2 - 12); ctx.lineTo(W / 2, H / 2 + 12);
    ctx.moveTo(W / 2 - 12, H / 2); ctx.lineTo(W / 2 + 12, H / 2);
    ctx.stroke();
    ctx.restore();
  }

  updateEmptyState() {
    const p = this.store.project;
    const empty = !p.clips.some((c) => c.kind !== 'audio');
    this.empty.hidden = !empty;
  }

  updateOsd() {
    const p = this.store.project;
    this.osdL.textContent = `${p.width}×${p.height} · ${Math.round(p.fps)}fps`;
    const hasPicture = p.clips.some((c) => c.kind !== 'audio');
    this.osdR.textContent = hasPicture ? (this.store.playing ? 'PLAY' : 'PAUSE') : '';
  }

  updateMeta(drawMs) {
    const p = this.store.project;
    const end = contentEnd(p);
    this.durText.textContent = `/ ${fmtTC(end, p.fps)}`;
    this.timeText.textContent = fmtTC(this.store.playhead, p.fps);
    const q = Math.round((p.settings.previewScale ?? 0.5) * 100);
    this.meta.textContent = `${this.comp.W}×${this.comp.H} · ${q}% · ${this.store.playing ? this.stats.fps + ' fps' : '就绪'} · 合成 ${drawMs.toFixed(1)}ms`;
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else this.stage.requestFullscreen?.().catch(() => toast('当前环境不支持全屏', 'warn'));
  }
}
