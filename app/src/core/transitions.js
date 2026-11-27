/**
 * 转场注册表：把「前一段画面 A」与「后一段画面 B」合成。
 * composite(ctx, {from, to, u, w, h}) —— from/to 为离屏 canvas。
 */
import { clamp } from './util.js';

export class TransitionRegistry {
  constructor() { this.map = new Map(); this.listeners = new Set(); }
  register(def) {
    if (!def || !def.id) throw new Error('转场需要 id');
    const d = { category: '溶解', params: [], composite: () => {}, ...def };
    this.map.set(d.id, d);
    this.listeners.forEach((f) => f());
    return d;
  }
  unregister(id) { this.map.delete(id); this.listeners.forEach((f) => f()); }
  get(id) { return this.map.get(id) || null; }
  all() { return Array.from(this.map.values()); }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  categories() {
    const out = [];
    for (const t of this.all()) if (!out.includes(t.category)) out.push(t.category);
    return out;
  }
}

export const transitions = new TransitionRegistry();

const drawA = (ctx, from, w, h, alpha = 1) => {
  ctx.globalAlpha = alpha;
  ctx.drawImage(from, 0, 0, w, h);
  ctx.globalAlpha = 1;
};

transitions.register({
  id: 'crossfade', name: '交叉溶解',
  composite({ ctx, from, to, u, w, h }) {
    drawA(ctx, from, w, h, 1);
    ctx.globalAlpha = clamp(u, 0, 1);
    ctx.drawImage(to, 0, 0, w, h);
    ctx.globalAlpha = 1;
  },
});

transitions.register({
  id: 'dipblack', name: '渐隐至黑', category: '过场',
  composite({ ctx, from, to, u, w, h }) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    if (u < 0.5) drawA(ctx, from, w, h, 1 - u * 2);
    else drawA(ctx, to, w, h, (u - 0.5) * 2);
  },
});

transitions.register({
  id: 'dipwhite', name: '渐隐至白', category: '过场',
  composite({ ctx, from, to, u, w, h }) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    if (u < 0.5) drawA(ctx, from, w, h, 1 - u * 2);
    else drawA(ctx, to, w, h, (u - 0.5) * 2);
  },
});

const wipe = (dir) => ({ ctx, from, to, u, w, h }) => {
  drawA(ctx, from, w, h, 1);
  ctx.save();
  ctx.beginPath();
  const k = clamp(u, 0, 1);
  if (dir === 'left') ctx.rect(0, 0, w * k, h);
  else if (dir === 'right') ctx.rect(w * (1 - k), 0, w * k, h);
  else if (dir === 'up') ctx.rect(0, 0, w, h * k);
  else ctx.rect(0, h * (1 - k), w, h * k);
  ctx.clip();
  ctx.drawImage(to, 0, 0, w, h);
  ctx.restore();
};

transitions.register({ id: 'wipeL', name: '擦除 →', category: '擦除', composite: wipe('left') });
transitions.register({ id: 'wipeR', name: '擦除 ←', category: '擦除', composite: wipe('right') });
transitions.register({ id: 'wipeU', name: '擦除 ↓', category: '擦除', composite: wipe('up') });
transitions.register({ id: 'wipeD', name: '擦除 ↑', category: '擦除', composite: wipe('down') });

transitions.register({
  id: 'slideL', name: '推移 →', category: '运动',
  composite({ ctx, from, to, u, w, h }) {
    const k = clamp(u, 0, 1);
    ctx.drawImage(from, -w * k, 0, w, h);
    ctx.drawImage(to, w * (1 - k), 0, w, h);
  },
});

transitions.register({
  id: 'slideU', name: '推移 ↑', category: '运动',
  composite({ ctx, from, to, u, w, h }) {
    const k = clamp(u, 0, 1);
    ctx.drawImage(from, 0, -h * k, w, h);
    ctx.drawImage(to, 0, h * (1 - k), w, h);
  },
});

transitions.register({
  id: 'zoomIn', name: '放大推近', category: '运动',
  composite({ ctx, from, to, u, w, h }) {
    const k = clamp(u, 0, 1);
    const sA = 1 + 0.28 * k;
    drawA(ctx, from, w, h, 1);
    ctx.save();
    ctx.globalAlpha = k;
    ctx.translate(w / 2, h / 2);
    ctx.scale(0.72 + 0.28 * k, 0.72 + 0.28 * k);
    ctx.translate(-w / 2, -h / 2);
    ctx.drawImage(to, 0, 0, w, h);
    ctx.restore();
    void sA;
  },
});

transitions.register({
  id: 'blurDissolve', name: '模糊溶解', category: '溶解',
  composite({ ctx, from, to, u, w, h }) {
    const k = clamp(u, 0, 1);
    const b = Math.sin(k * Math.PI) * 16;
    ctx.filter = b > 0.4 ? `blur(${b}px)` : 'none';
    drawA(ctx, from, w, h, 1 - k);
    ctx.globalAlpha = k;
    ctx.drawImage(to, 0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
  },
});

transitions.register({
  id: 'pixelDissolve', name: '像素溶解', category: '溶解',
  composite({ ctx, to, u, w, h }) {
    const k = clamp(u, 0, 1);
    const s = Math.max(1, Math.round((1 - k) * 40) + 1);
    ctx.imageSmoothingEnabled = false;
    const sw = Math.max(1, Math.round(w / s)), sh = Math.max(1, Math.round(h / s));
    ctx.drawImage(to, 0, 0, sw, sh, 0, 0, sw * s, sh * s);
    ctx.imageSmoothingEnabled = true;
  },
});
