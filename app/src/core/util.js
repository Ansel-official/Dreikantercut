/**
 * 基础工具：DOM 构建、事件总线、格式化、文件操作
 * 无第三方依赖，直接以 ES Module 运行。
 */

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const round = (v, p = 2) => {
  const m = Math.pow(10, p);
  return Math.round(v * m) / m;
};
export const sum = (arr) => arr.reduce((a, b) => a + b, 0);
export const isNum = (v) => typeof v === 'number' && isFinite(v);

let _seq = 0;
export function uid(prefix = 'id') {
  _seq = (_seq + 1) % 100000;
  return `${prefix}_${Date.now().toString(36).slice(-5)}${_seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/* ------------------------------------------------------------------ DOM ---- */

export function append(node, kids) {
  for (const k of kids.flat(4)) {
    if (k == null || k === false || k === true) continue;
    node.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

/**
 * 极简 hyperscript。
 * h('div', { class: 'x', style: { color: 'red' }, onclick }, 'text', childNode)
 */
export function h(tag, props, ...kids) {
  const node = document.createElement(tag);
  if (props != null && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    kids.unshift(props);
    props = null;
  }
  if (props) {
    for (const key in props) {
      const v = props[key];
      if (v == null || v === false) continue;
      if (key === 'class' || key === 'className') node.className = v;
      else if (key === 'style') {
        if (typeof v === 'string') node.style.cssText = v;
        else for (const s in v) node.style.setProperty(s, v[s]);
      } else if (key === 'dataset') Object.assign(node.dataset, v);
      else if (key === 'text') node.textContent = v;
      else if (key === 'html') node.innerHTML = v;
      else if (key.startsWith('on') && typeof v === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), v);
      } else if (key in node && typeof v !== 'object') {
        try { node[key] = v; } catch { node.setAttribute(key, v); }
      } else node.setAttribute(key, v);
    }
  }
  append(node, kids);
  return node;
}

export const qs = (sel, root = document) => root.querySelector(sel);
export const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export function on(target, type, fn, opts) {
  target.addEventListener(type, fn, opts);
  return () => target.removeEventListener(type, fn, opts);
}
export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

/* -------------------------------------------------------------- Emitter ---- */

export class Emitter {
  constructor() { this._h = new Map(); }
  on(type, fn) {
    if (!this._h.has(type)) this._h.set(type, new Set());
    this._h.get(type).add(fn);
    return () => this.off(type, fn);
  }
  once(type, fn) {
    const off = this.on(type, (p) => { off(); fn(p); });
    return off;
  }
  off(type, fn) { this._h.get(type)?.delete(fn); }
  emit(type, payload) {
    const set = this._h.get(type);
    if (set) for (const fn of Array.from(set)) {
      try { fn(payload); } catch (e) { console.error(`[emit:${type}]`, e); }
    }
    const all = this._h.get('*');
    if (all) for (const fn of Array.from(all)) {
      try { fn(type, payload); } catch (e) { console.error('[emit:*]', e); }
    }
  }
}

/* --------------------------------------------------------------- 格式化 ---- */

export function fmtTC(sec, fps = 30, withFrames = true) {
  if (!isNum(sec)) sec = 0;
  const neg = sec < 0;
  sec = Math.abs(sec);
  const fpsI = Math.max(1, Math.round(fps));
  const totalFrames = Math.round(sec * fpsI);
  const f = totalFrames % fpsI;
  const totalSec = Math.floor(totalFrames / fpsI);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const p = (n, len = 2) => String(n).padStart(len, '0');
  const base = `${p(hh)}:${p(m)}:${p(s)}`;
  return (neg ? '-' : '') + (withFrames ? `${base}:${p(f)}` : base);
}

export function fmtDur(sec) {
  if (!isNum(sec) || sec <= 0) return '0.0s';
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return `${m}:${String(s).padStart(2, '0')}`;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function parseTC(str, fps = 30) {
  if (!str) return 0;
  const clean = String(str).trim().replace(',', '.');
  const m = clean.match(/^(\d+):(\d{1,2}):(\d{1,2})(?:[:.](\d{1,3}))?$/) || clean.match(/^(\d+):(\d{1,2})(?:[:.](\d{1,3}))?$/);
  if (!m) {
    const n = parseFloat(clean);
    return isNum(n) ? n : 0;
  }
  const fpsI = Math.max(1, Math.round(fps));
  if (m.length === 5) return +m[1] * 3600 + +m[2] * 60 + +m[3] + (+m[4] || 0) / fpsI;
  if (m.length === 4) return +m[1] * 60 + +m[2] + (+m[3] || 0) / fpsI;
  return 0;
}

export function fmtBytes(n) {
  if (!n) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

export function fmtDate(ts) {
  const d = new Date(ts || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtNum(v, digits = 2) {
  if (!isNum(v)) v = 0;
  return Math.abs(v - Math.round(v)) < 0.005 ? String(Math.round(v)) : v.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

export function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* -------------------------------------------------------------- 节流等 ---- */

export function rafThrottle(fn) {
  let queued = false;
  let lastArgs;
  return function (...args) {
    lastArgs = args;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn.apply(this, lastArgs); });
  };
}

export function debounce(fn, ms = 200) {
  let t = 0;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => r()));
}

/* --------------------------------------------------------------- 文件等 ---- */

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
  return url;
}

export function pickFiles({ accept = '', multiple = true } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    input.addEventListener('change', () => {
      resolve(Array.from(input.files || []));
      input.remove();
    });
    document.body.appendChild(input);
    input.click();
    // 用户取消时不会触发 change，交给 GC 即可
  });
}

export function pickSave(name = 'file') {
  const input = h('input', { type: 'file', nwsaveas: name, style: { display: 'none' } });
  document.body.appendChild(input);
  input.click();
  input.remove();
}

/** 用 File System Access API 保存；不支持时退回下载 */
export async function saveBlobAs(blob, suggestedName, types) {
  try {
    if (window.showSaveFilePicker) {
      const handle = await window.showSaveFilePicker({
        suggestedName,
        types: types || [{ description: '文件', accept: { [blob.type || 'application/octet-stream']: ['.' + suggestedName.split('.').pop()] } }],
      });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return { ok: true, path: handle.name };
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: false, canceled: true };
  }
  downloadBlob(blob, suggestedName);
  return { ok: true, path: suggestedName };
}

export const isTouch = () => matchMedia('(pointer: coarse)').matches;
export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

export function deepClone(v) {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(v); } catch { /* fallthrough */ }
  }
  return JSON.parse(JSON.stringify(v));
}

/** 数值输入：支持上下箭头 / 步进 */
export function numInput({ value = 0, min = -Infinity, max = Infinity, step = 1, digits = 2, width = 58, oninput, title }) {
  const input = h('input', {
    type: 'text',
    value: fmtNum(value, digits),
    class: 'mono',
    style: { width: width + 'px', textAlign: 'right' },
    title: title || '',
  });
  const commit = () => {
    let v = parseFloat(String(input.value).replace(',', '.'));
    if (!isNum(v)) v = value;
    v = clamp(v, min, max);
    input.value = fmtNum(v, digits);
    oninput && oninput(v);
    value = v;
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { commit(); input.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const s = (e.shiftKey ? step * 10 : e.altKey ? step / 10 : step) * (e.key === 'ArrowUp' ? 1 : -1);
      let v = (parseFloat(input.value) || 0) + s;
      v = clamp(v, min, max);
      input.value = fmtNum(v, digits);
      oninput && oninput(v);
    }
  });
  input.addEventListener('pointerdown', (e) => e.stopPropagation());
  return input;
}

/** 拖动式数值（可用于监视器缩放等） */
export function dragNumber(el, { get, set, step = 0.01, min = -Infinity, max = Infinity }) {
  let startX = 0, startV = 0, active = false;
  el.addEventListener('pointerdown', (e) => {
    active = true; startX = e.clientX; startV = get();
    el.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => {
    if (!active) return;
    const d = (e.clientX - startX) * step * (e.shiftKey ? 0.2 : 1);
    set(clamp(startV + d, min, max));
  });
  const end = (e) => { active = false; try { el.releasePointerCapture(e.pointerId); } catch { } };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
