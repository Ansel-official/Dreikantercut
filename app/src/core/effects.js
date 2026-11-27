/**
 * 特效注册表。
 * 三种类型：
 *   filter  —— 合并进 ctx.filter 字符串，单次绘制完成（最快）
 *   overlay —— 在片段像素之上叠加绘制（暗角、颗粒、泛光……）
 *   pixel   —— 逐像素处理（色键、马赛克……，预览时按分辨率缩放执行）
 *   matrix  —— 修改绘制矩阵（镜像等）
 */
import { uid, clamp } from './util.js';

export class EffectRegistry {
  constructor() {
    this.map = new Map();
    this.listeners = new Set();
  }

  register(def) {
    if (!def || !def.id) throw new Error('特效需要 id');
    const normalized = {
      category: '其他',
      kind: 'filter',
      params: [],
      ...def,
      plugin: def.plugin || null,
    };
    this.map.set(normalized.id, normalized);
    this.listeners.forEach((fn) => fn());
    return normalized;
  }

  unregister(id) { this.map.delete(id); this.listeners.forEach((fn) => fn()); }
  get(id) { return this.map.get(id) || null; }
  all() { return Array.from(this.map.values()); }
  list() { return this.all(); }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  categories() {
    const out = [];
    for (const e of this.all()) if (!out.includes(e.category)) out.push(e.category);
    return out;
  }

  /** 创建特效实例（含默认参数） */
  make(id) {
    const def = this.get(id);
    if (!def) return null;
    const params = {};
    for (const p of def.params) params[p.key] = p.default;
    return { id: uid('fx'), type: id, enabled: true, params };
  }

  defaultsFor(id) {
    const def = this.get(id);
    if (!def) return {};
    const out = {};
    for (const p of def.params) out[p.key] = p.default;
    return out;
  }
}

export const effects = new EffectRegistry();

/* --------------------------------------------------------------- 辅助 ---- */

let _noise = null;
function noiseCanvas() {
  if (_noise) return _noise;
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 128 + (Math.random() - 0.5) * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  _noise = c;
  return c;
}

function contrastColor(hex) {
  return hex;
}

/* --------------------------------------------------------- 内置特效 ---- */

// 调色类（filter）
const filterFx = [
  { id: 'brightness', name: '亮度', category: '调色', params: [{ key: 'v', label: '亮度', type: 'range', min: 0, max: 2, step: 0.01, default: 1 }], filter: (p) => `brightness(${clamp(p.v, 0, 2)})` },
  { id: 'contrast', name: '对比度', category: '调色', params: [{ key: 'v', label: '对比度', type: 'range', min: 0, max: 3, step: 0.01, default: 1 }], filter: (p) => `contrast(${clamp(p.v, 0, 3)})` },
  { id: 'saturation', name: '饱和度', category: '调色', params: [{ key: 'v', label: '饱和度', type: 'range', min: 0, max: 3, step: 0.01, default: 1 }], filter: (p) => `saturate(${clamp(p.v, 0, 3)})` },
  { id: 'hue', name: '色相旋转', category: '调色', params: [{ key: 'v', label: '角度', type: 'range', min: -180, max: 180, step: 1, default: 0, unit: '°' }], filter: (p) => `hue-rotate(${p.v}deg)` },
  { id: 'exposure', name: '曝光', category: '调色', params: [{ key: 'v', label: 'EV', type: 'range', min: -2, max: 2, step: 0.05, default: 0 }], filter: (p) => `brightness(${Math.pow(2, p.v)})` },
  { id: 'grayscale', name: '黑白', category: '调色', params: [{ key: 'a', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 1 }], filter: (p) => `grayscale(${p.a})` },
  { id: 'sepia', name: '棕褐', category: '调色', params: [{ key: 'a', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 1 }], filter: (p) => `sepia(${p.a})` },
  { id: 'invert', name: '反相', category: '调色', params: [{ key: 'a', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 1 }], filter: (p) => `invert(${p.a})` },
  { id: 'blur', name: '模糊', category: '风格', params: [{ key: 'v', label: '半径', type: 'range', min: 0, max: 40, step: 0.5, default: 0, unit: 'px' }], filter: (p) => (p.v > 0.1 ? `blur(${p.v}px)` : 'none') },
  {
    id: 'sharpen', name: '锐度', category: '风格',
    params: [{ key: 'a', label: '强度', type: 'range', min: 0, max: 3, step: 0.05, default: 1 }],
    filter: (p) => `contrast(${1 + p.a * 0.3}) saturate(${1 + p.a * 0.12}) brightness(${1 - p.a * 0.015})`,
  },
];
for (const d of filterFx) effects.register(d);

// 叠加类
effects.register({
  id: 'vignette', name: '暗角', category: '风格', kind: 'overlay',
  params: [
    { key: 'amount', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 0.55 },
    { key: 'radius', label: '范围', type: 'range', min: 0.2, max: 1, step: 0.01, default: 0.72 },
  ],
  apply(ctx, { w, h, p }) {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * p.radius * 0.45, w / 2, h / 2, Math.max(w, h) * 0.72);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${clamp(p.amount, 0, 1)})`);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  },
});

effects.register({
  id: 'grain', name: '颗粒', category: '风格', kind: 'overlay',
  params: [
    { key: 'amount', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 0.18 },
    { key: 'scale', label: '颗粒大小', type: 'range', min: 1, max: 4, step: 1, default: 1 },
  ],
  apply(ctx, { w, h, p }) {
    const pat = ctx.createPattern(noiseCanvas(), 'repeat');
    if (!pat) return;
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = clamp(p.amount, 0, 1);
    const s = Math.max(1, p.scale);
    ctx.scale(s, s);
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, w / s, h / s);
    ctx.restore();
  },
});

effects.register({
  id: 'temp', name: '色温', category: '调色', kind: 'overlay',
  params: [{ key: 'v', label: '冷 / 暖', type: 'range', min: -1, max: 1, step: 0.01, default: 0 }],
  apply(ctx, { w, h, p }) {
    if (!p.v) return;
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = Math.abs(p.v) * 0.42;
    ctx.fillStyle = p.v > 0 ? '#ff9d4d' : '#4d8bff';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  },
});

effects.register({
  id: 'tint', name: '色调', category: '调色', kind: 'overlay',
  params: [{ key: 'v', label: '绿 / 品红', type: 'range', min: -1, max: 1, step: 0.01, default: 0 }],
  apply(ctx, { w, h, p }) {
    if (!p.v) return;
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = Math.abs(p.v) * 0.4;
    ctx.fillStyle = p.v > 0 ? '#4dff9d' : '#ff4dd2';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  },
});

effects.register({
  id: 'bloom', name: '泛光', category: '风格', kind: 'overlay',
  params: [
    { key: 'amount', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 0.35 },
    { key: 'radius', label: '半径', type: 'range', min: 2, max: 40, step: 1, default: 14 },
  ],
  apply(ctx, { w, h, p, src, scratch }) {
    if (p.amount <= 0.001) return;
    const s = scratch(w, h);
    const sctx = s.getContext('2d');
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, w, h);
    sctx.filter = `blur(${p.radius}px) brightness(1.25) contrast(1.15)`;
    sctx.drawImage(src, 0, 0, w, h);
    sctx.filter = 'none';
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(p.amount, 0, 1) * 0.75;
    ctx.drawImage(s, 0, 0, w, h);
    ctx.restore();
  },
});

effects.register({
  id: 'scanline', name: '扫描线', category: '风格', kind: 'overlay',
  params: [
    { key: 'amount', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 0.3 },
    { key: 'gap', label: '间距', type: 'range', min: 2, max: 14, step: 1, default: 4 },
  ],
  apply(ctx, { w, h, p }) {
    ctx.save();
    ctx.globalAlpha = clamp(p.amount, 0, 1) * 0.55;
    ctx.fillStyle = '#000';
    for (let y = 0; y < h; y += Math.max(2, p.gap)) ctx.fillRect(0, y, w, 1);
    ctx.restore();
  },
});

effects.register({
  id: 'oldfilm', name: '旧胶片', category: '风格', kind: 'overlay',
  params: [
    { key: 'amount', label: '强度', type: 'range', min: 0, max: 1, step: 0.01, default: 0.6 },
    { key: 'flicker', label: '闪烁', type: 'range', min: 0, max: 1, step: 0.01, default: 0.35 },
  ],
  apply(ctx, { w, h, p, time }) {
    const a = clamp(p.amount, 0, 1);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = a * 0.5;
    ctx.fillStyle = '#c9a24a';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    if (p.flicker > 0) {
      const f = (Math.sin(time * 23.7) + Math.sin(time * 7.3)) * 0.5;
      ctx.globalAlpha = Math.max(0, f) * p.flicker * 0.18;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  },
});

// 像素类
effects.register({
  id: 'chromakey', name: '色键抠像', category: '抠像', kind: 'pixel',
  params: [
    { key: 'key', label: '键色', type: 'color', default: '#00c000' },
    { key: 'tolerance', label: '容差', type: 'range', min: 0, max: 1, step: 0.01, default: 0.28 },
    { key: 'softness', label: '羽化', type: 'range', min: 0, max: 0.6, step: 0.01, default: 0.1 },
    { key: 'spill', label: '溢色抑制', type: 'range', min: 0, max: 1, step: 0.01, default: 0.3 },
  ],
  apply(ctx, { w, h, p }) {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const kr = parseInt(p.key.slice(1, 3), 16);
    const kg = parseInt(p.key.slice(3, 5), 16);
    const kb = parseInt(p.key.slice(5, 7), 16);
    const tol = p.tolerance * 441.67; // 最大色距
    const soft = Math.max(1, p.softness * 441.67);
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const dist = Math.sqrt((r - kr) ** 2 + (g - kg) ** 2 + (b - kb) ** 2);
      if (dist < tol) d[i + 3] = 0;
      else if (dist < tol + soft) d[i + 3] = Math.round(((dist - tol) / soft) * 255);
      else if (p.spill > 0) {
        const mx = Math.max(r, b);
        if (g > mx) {
          const k = 1 - p.spill;
          d[i + 1] = Math.round(mx + (g - mx) * k);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  },
});

effects.register({
  id: 'pixelate', name: '马赛克', category: '风格', kind: 'overlay',
  params: [{ key: 'size', label: '块大小', type: 'range', min: 2, max: 64, step: 1, default: 12 }],
  apply(ctx, { w, h, p, src, scratch }) {
    const s = Math.max(2, Math.round(p.size));
    const sw = Math.max(1, Math.round(w / s)), sh = Math.max(1, Math.round(h / s));
    const t = scratch(sw, sh);
    const tctx = t.getContext('2d');
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.clearRect(0, 0, sw, sh);
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(src, 0, 0, sw, sh);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(t, 0, 0, sw, sh, 0, 0, sw * s, sh * s);
    ctx.restore();
  },
});

effects.register({
  id: 'posterize', name: '色调分离', category: '风格', kind: 'pixel',
  params: [{ key: 'levels', label: '色阶', type: 'range', min: 2, max: 16, step: 1, default: 5 }],
  apply(ctx, { w, h, p }) {
    const n = Math.max(2, Math.round(p.levels));
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const step = 255 / (n - 1);
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.round(d[i] / step) * step;
      d[i + 1] = Math.round(d[i + 1] / step) * step;
      d[i + 2] = Math.round(d[i + 2] / step) * step;
    }
    ctx.putImageData(img, 0, 0);
  },
});

// 矩阵类
effects.register({
  id: 'flipH', name: '水平镜像', category: '变换', kind: 'matrix',
  params: [{ key: 'on', label: '启用', type: 'toggle', default: true }],
  matrix(ctx, { w, h, p }) {
    if (!p.on) return;
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  },
});

effects.register({
  id: 'flipV', name: '垂直翻转', category: '变换', kind: 'matrix',
  params: [{ key: 'on', label: '启用', type: 'toggle', default: true }],
  matrix(ctx, { w, h, p }) {
    if (!p.on) return;
    ctx.translate(0, h);
    ctx.scale(1, -1);
  },
});

effects.register({
  id: 'rotate', name: '画面旋转', category: '变换', kind: 'matrix',
  params: [
    { key: 'deg', label: '角度', type: 'range', min: -180, max: 180, step: 1, default: 0, unit: '°' },
    { key: 'zoom', label: '缩放填充', type: 'range', min: 1, max: 1.6, step: 0.01, default: 1 },
  ],
  matrix(ctx, { w, h, p }) {
    const r = (p.deg * Math.PI) / 180;
    if (!p.deg) return;
    ctx.translate(w / 2, h / 2);
    ctx.rotate(r);
    ctx.scale(p.zoom, p.zoom);
    ctx.translate(-w / 2, -h / 2);
  },
});

/* 特效实例参数合并（供渲染器调用） */
export function effectParams(fx) {
  const def = effects.get(fx.type);
  if (!def) return fx.params || {};
  return Object.assign(effects.defaultsFor(fx.type), fx.params || {});
}

export { contrastColor };
