/**
 * 合成器：按时间把多轨片段画到 2D canvas 上。
 * 预览与导出共用同一套绘制逻辑，保证所见即所得。
 */
import { clamp } from './util.js';
import { clipProp, sourceTime, fitRect, clipGain } from './model.js';
import { effects as effectRegistry } from './effects.js';
import { transitions as transitionRegistry } from './transitions.js';

const BLEND = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  difference: 'difference',
  'add': 'lighter',
};

const EPS = 1e-4;

export class Compositor {
  constructor() {
    this.q = 1;
    this.W = 0;
    this.H = 0;
    this.layerA = document.createElement('canvas');
    this.layerB = document.createElement('canvas');
    this.scratch = new Map();
  }

  resize(project, quality = 1) {
    const q = Math.max(0.1, quality);
    const W = Math.max(16, Math.round(project.width * q));
    const H = Math.max(16, Math.round(project.height * q));
    if (W !== this.W || H !== this.H || q !== this.q) {
      this.W = W; this.H = H; this.q = q;
      this.layerA.width = W; this.layerA.height = H;
      this.layerB.width = W; this.layerB.height = H;
      this.scratch.clear();
    }
  }

  _scratch(w, h) {
    const key = `${w}x${h}`;
    let c = this.scratch.get(key);
    if (!c) {
      c = document.createElement('canvas');
      c.width = w; c.height = h;
      if (this.scratch.size > 6) this.scratch.clear();
      this.scratch.set(key, c);
    }
    return c;
  }

  /**
   * @param {CanvasRenderingContext2D} ctx 目标上下文（尺寸 = W,H）
   * @param {{project:object, time:number, frameFor:function, showPlaceholder?:boolean}} opts
   */
  render(ctx, opts) {
    const { project, time, frameFor, showPlaceholder = true } = opts;
    this.resize(project, this.q);
    const W = this.W, H = this.H;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    const env = { project, time, frameFor, showPlaceholder, q: this.q, W, H };

    const videoTracks = project.tracks.filter((t) => t.kind === 'video' && !t.hidden);
    // 数组末尾是最底层，故倒序绘制
    for (let i = videoTracks.length - 1; i >= 0; i--) {
      this._drawTrack(ctx, videoTracks[i], time, env);
    }
    return true;
  }

  _trackClips(project, trackId) {
    const out = [];
    for (const c of project.clips) if (c.trackId === trackId) out.push(c);
    out.sort((a, b) => a.start - b.start);
    return out;
  }

  _drawTrack(ctx, track, time, env) {
    const clips = this._trackClips(env.project, track.id);
    if (!clips.length) return;
    let idx = -1;
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      if (time >= c.start - EPS && time < c.start + c.duration - EPS) idx = i;
    }
    if (idx < 0) return;
    const clip = clips[idx];
    const tr = clip.transitionIn;
    if (tr && tr.type && tr.duration > 0.02 && time < clip.start + tr.duration - EPS) {
      const prev = clips[idx - 1] || null;
      const def = transitionRegistry.get(tr.type);
      const u = clamp((time - clip.start) / tr.duration, 0, 1);
      this._renderClipTo(this.layerB, clip, time, env);
      const bctx = this.layerB.getContext('2d');
      void bctx;
      if (def) {
        if (prev) {
          const prevEnd = prev.start + prev.duration;
          this._renderClipTo(this.layerA, prev, Math.min(time, prevEnd - 0.001), env);
        } else {
          const actx = this.layerA.getContext('2d');
          actx.setTransform(1, 0, 0, 1, 0, 0);
          actx.clearRect(0, 0, this.W, this.H);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.save();
        def.composite({ ctx, from: this.layerA, to: this.layerB, u, w: this.W, h: this.H });
        ctx.restore();
        return;
      }
    }
    this._blit(ctx, clip, time, env);
  }

  _blit(ctx, clip, time, env) {
    this._renderClipTo(this.layerA, clip, time, env);
    const tLocal = clamp(time - clip.start, 0, clip.duration);
    const alpha = clamp(clipProp(clip, 'transform.opacity', tLocal) ?? 1, 0, 1);
    if (alpha <= 0.001) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = BLEND[clip.blend || 'normal'] || 'source-over';
    ctx.drawImage(this.layerA, 0, 0);
    ctx.restore();
  }

  _renderClipTo(canvas, clip, time, env) {
    const ctx = canvas.getContext('2d');
    const q = this.q;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.clearRect(0, 0, this.W, this.H);

    const tLocal = clamp(time - clip.start, 0, Math.max(0.0001, clip.duration - 0.0001));
    const project = env.project;

    // 1) 主体绘制
    if (clip.kind === 'text') this._drawText(ctx, clip, tLocal, env);
    else if (clip.kind === 'solid' || clip.kind === 'color') this._drawSolid(ctx, clip, env);
    else this._drawMedia(ctx, clip, tLocal, time, env);

    // 2) 叠加 / 像素 / 矩阵（矩阵类已在上一步生效，这里跳过）
    const list = (clip.effects || []).filter((f) => f.enabled !== false);
    if (!list.length) return;
    const fxEnv = {
      w: this.W, h: this.H, q, time, tLocal, project,
      src: canvas,
      scratch: (w, h) => this._scratch(w, h),
      fx: clip,
    };
    for (const fx of list) {
      const def = effectRegistry.get(fx.type);
      if (!def || def.kind === 'matrix') continue;
      const params = Object.assign({}, effectDefaults(def), fx.params || {});
      try {
        if (def.kind === 'filter') {
          // filter 在主体绘制时已经合成，若因顺序原因未生效则这里补一次
          continue;
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.save();
        def.apply(ctx, { ...fxEnv, p: params });
        ctx.restore();
      } catch (e) {
        console.warn('[effect]', fx.type, e);
      }
    }
  }

  _composeFilters(clip, tLocal) {
    const parts = [];
    for (const fx of clip.effects || []) {
      if (fx.enabled === false) continue;
      const def = effectRegistry.get(fx.type);
      if (!def || def.kind !== 'filter' || typeof def.filter !== 'function') continue;
      const params = Object.assign({}, effectDefaults(def), fx.params || {});
      const s = def.filter(params);
      if (s && s !== 'none') parts.push(s);
    }
    return parts.length ? parts.join(' ') : 'none';
  }

  _applyMatrix(ctx, clip, env) {
    for (const fx of clip.effects || []) {
      if (fx.enabled === false) continue;
      const def = effectRegistry.get(fx.type);
      if (!def || def.kind !== 'matrix') continue;
      const params = Object.assign({}, effectDefaults(def), fx.params || {});
      try { def.matrix(ctx, { w: env.project.width, h: env.project.height, p: params, q: this.q }); } catch (e) { console.warn(e); }
    }
  }

  _drawMedia(ctx, clip, tLocal, time, env) {
    const project = env.project;
    const q = this.q;
    const srcTime = sourceTime(clip, clip.start + tLocal);
    const frame = env.frameFor(clip.mediaId, srcTime, clip);
    const filter = this._composeFilters(clip, tLocal);

    if (!frame) {
      if (env.showPlaceholder) {
        const exists = (project.media || []).some((m) => m.id === clip.mediaId && !m.missing);
        ctx.setTransform(q, 0, 0, q, 0, 0);
        ctx.fillStyle = exists ? '#0a0b0c' : '#15171a';
        ctx.fillRect(0, 0, project.width, project.height);
        if (!exists) {
          ctx.fillStyle = '#3a3f45';
          ctx.font = `500 ${Math.round(project.height * 0.026)}px "Microsoft YaHei UI", "Segoe UI", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('素材丢失 · 在媒体池右键重新链接', project.width / 2, project.height / 2);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      return;
    }

    const { source, width, height } = frame;
    const sw0 = width || source.videoWidth || source.naturalWidth || project.width;
    const sh0 = height || source.videoHeight || source.naturalHeight || project.height;
    const fit = fitRect(sw0, sh0, project.width, project.height);
    const crop = clip.crop || { l: 0, t: 0, r: 0, b: 0 };
    const sx = sw0 * crop.l;
    const sy = sh0 * crop.t;
    const sw = Math.max(1, sw0 * (1 - crop.l - crop.r));
    const sh = Math.max(1, sh0 * (1 - crop.t - crop.b));
    const dx = fit.x + fit.w * crop.l;
    const dy = fit.y + fit.h * crop.t;
    const dw = Math.max(1, fit.w * (1 - crop.l - crop.r));
    const dh = Math.max(1, fit.h * (1 - crop.t - crop.b));

    const tx = clipProp(clip, 'transform.x', tLocal) ?? 0;
    const ty = clipProp(clip, 'transform.y', tLocal) ?? 0;
    const scale = clipProp(clip, 'transform.scale', tLocal) ?? 1;
    const rot = clipProp(clip, 'transform.rotate', tLocal) ?? 0;

    const cx = dx + dw / 2 + tx;
    const cy = dy + dh / 2 + ty;

    ctx.save();
    ctx.setTransform(q, 0, 0, q, 0, 0);
    ctx.filter = filter;
    ctx.translate(cx, cy);
    if (rot) ctx.rotate((rot * Math.PI) / 180);
    if (scale !== 1) ctx.scale(scale, scale);
    this._applyMatrix(ctx, clip, env);
    ctx.translate(-(dx + dw / 2), -(dy + dh / 2));
    try {
      ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
    } catch (e) {
      // 视频尚未解出首帧时会抛错，忽略
    }
    ctx.filter = 'none';
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  _drawSolid(ctx, clip, env) {
    const project = env.project;
    ctx.setTransform(this.q, 0, 0, this.q, 0, 0);
    const w = project.width, h = project.height;
    if (clip.solid2 && clip.solid2 !== clip.solid) {
      const a = ((clip.solidAngle || 135) * Math.PI) / 180;
      const x = Math.cos(a), y = Math.sin(a);
      const g = ctx.createLinearGradient(w / 2 - (x * w) / 2, h / 2 - (y * h) / 2, w / 2 + (x * w) / 2, h / 2 + (y * h) / 2);
      g.addColorStop(0, clip.solid || '#000');
      g.addColorStop(1, clip.solid2);
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = clip.solid || '#101418';
    }
    ctx.fillRect(0, 0, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /* --------------------------------------------------------- 文字渲染 ---- */

  _drawText(ctx, clip, tLocal, env) {
    const project = env.project;
    const q = this.q;
    const t = clip.text || {};
    const W = project.width, H = project.height;
    const dur = Math.max(0.001, clip.duration);
    const ct = clamp(tLocal, 0, dur);

    // 动画参数
    let alpha = 1, dyOff = 0, scale = 1, blurPx = 0, reveal = null;
    const anim = t.anim || 'none';
    const inDur = Math.min(0.5, dur * 0.35);
    const outDur = Math.min(0.4, dur * 0.3);
    const uIn = clamp(ct / inDur, 0, 1);
    const uOut = clamp((dur - ct) / outDur, 0, 1);
    const ease = (x) => 1 - Math.pow(1 - x, 3);

    if (anim === 'fade') { alpha = Math.min(ease(uIn), ease(uOut)); }
    else if (anim === 'up') { dyOff = (1 - ease(uIn)) * (t.size || 90) * 0.6; alpha = Math.min(ease(uIn), ease(uOut)); }
    else if (anim === 'down') { dyOff = -(1 - ease(uIn)) * (t.size || 90) * 0.6; alpha = Math.min(ease(uIn), ease(uOut)); }
    else if (anim === 'pop') {
      const k = ease(uIn);
      scale = 0.86 + 0.14 * k + (1 - k) * 0.06;
      alpha = Math.min(k * 1.2, 1) * (uOut < 1 ? ease(uOut) : 1);
    } else if (anim === 'blur') { blurPx = (1 - ease(uIn)) * 18; alpha = Math.min(ease(uIn), ease(uOut)); }
    else if (anim === 'type') {
      const total = (t.content || '').length || 1;
      const p = clamp((ct - 0.02) / Math.max(0.4, dur * 0.55), 0, 1);
      reveal = Math.max(1, Math.round(total * p));
    }

    const fontSize = Math.max(8, t.size || 90);
    const weight = t.weight || 700;
    const fontFamily = t.font || 'system-ui, sans-serif';
    ctx.setTransform(q, 0, 0, q, 0, 0);
    ctx.filter = blurPx > 0.3 ? `blur(${blurPx}px)` : 'none';
    ctx.globalAlpha = clamp(alpha, 0, 1);

    ctx.font = `${weight} ${fontSize}px ${fontFamily}`;
    try { ctx.letterSpacing = `${(t.letterSpacing || 0) * fontSize}px`; } catch { }
    ctx.textAlign = t.align || 'center';
    ctx.textBaseline = 'middle';

    // 布局
    const maxW = Math.max(40, (t.maxWidth || 0.86) * W);
    let raw = String(t.content ?? '');
    if (reveal != null) raw = raw.slice(0, reveal);
    const lines = [];
    for (const seg of raw.split('\n')) {
      if (!seg) { lines.push(''); continue; }
      let cur = '';
      for (const ch of seg) {
        const test = cur + ch;
        if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = ch; }
        else cur = test;
      }
      lines.push(cur);
    }

    const lineH = fontSize * (t.lineHeight || 1.2);
    const totalH = lineH * lines.length;
    const cx = (t.x ?? 0.5) * W;
    const cy = (t.y ?? 0.5) * H + dyOff;
    const startY = cy - totalH / 2 + lineH / 2;

    // 整体变换（片段 transform 叠加）
    const tx = clipProp(clip, 'transform.x', tLocal) ?? 0;
    const ty = clipProp(clip, 'transform.y', tLocal) ?? 0;
    const tscale = (clipProp(clip, 'transform.scale', tLocal) ?? 1) * scale;
    const trot = clipProp(clip, 'transform.rotate', tLocal) ?? 0;
    ctx.save();
    ctx.translate(cx + tx, cy + ty);
    if (trot) ctx.rotate((trot * Math.PI) / 180);
    if (tscale !== 1) ctx.scale(tscale, tscale);
    ctx.translate(-cx, -cy);

    // 背景板
    if (t.bg && t.bg !== 'transparent') {
      ctx.fillStyle = t.bg;
      const padX = fontSize * (t.bgPad ?? 0.4);
      const padY = fontSize * (t.bgPad ?? 0.4) * 0.55;
      for (let i = 0; i < lines.length; i++) {
        const lw = ctx.measureText(lines[i]).width;
        let x = cx;
        if (t.align === 'left') x = cx;
        else if (t.align === 'right') x = cx;
        const bx = t.align === 'center' ? x - lw / 2 : t.align === 'right' ? x - lw : x;
        ctx.fillRect(bx - padX, startY + i * lineH - lineH / 2 - padY + fontSize * 0.06, lw + padX * 2, lineH + padY * 2 - fontSize * 0.1);
      }
    }

    if (t.shadow > 0) {
      ctx.shadowColor = `rgba(0,0,0,${clamp(t.shadow, 0, 1)})`;
      ctx.shadowBlur = fontSize * 0.14;
      ctx.shadowOffsetY = fontSize * 0.035;
    }
    if (t.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = t.stroke || '#000';
      ctx.lineWidth = t.strokeWidth;
      for (let i = 0; i < lines.length; i++) ctx.strokeText(lines[i], cx, startY + i * lineH);
    }
    ctx.fillStyle = t.color || '#fff';
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], cx, startY + i * lineH);

    ctx.restore();
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    try { ctx.letterSpacing = '0px'; } catch { }
  }
}

function effectDefaults(def) {
  const out = {};
  for (const p of def.params || []) out[p.key] = p.default;
  return out;
}

/** 音频增益（供混音使用，导出时另走 OfflineAudioContext） */
export function timelineGainAt(project, clip, tLocal) {
  return clipGain(clip, tLocal);
}
