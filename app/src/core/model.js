/**
 * 项目数据模型：片段、轨道、关键帧、取帧求值。
 * 所有时间单位均为「秒」，帧率仅用于时间码显示与导出。
 */
import { uid, clamp, isNum } from './util.js';

export const APP_VERSION = '1.0.0';
export const SCHEMA_VERSION = 1;

export const FPS_PRESETS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
export const RES_PRESETS = [
  { label: '1080p 16:9', w: 1920, h: 1080 },
  { label: '720p 16:9', w: 1280, h: 720 },
  { label: '4K 16:9', w: 3840, h: 2160 },
  { label: '竖屏 9:16 1080', w: 1080, h: 1920 },
  { label: '方形 1:1', w: 1080, h: 1080 },
  { label: '竖屏 4:5', w: 1080, h: 1350 },
  { label: '竖屏 3:4', w: 1080, h: 1440 },
  { label: '2.39:1 宽银幕', w: 1920, h: 804 },
];

export const CLIP_KINDS = ['video', 'audio', 'image', 'text', 'solid'];

export const DEFAULT_TRANSFORM = () => ({
  x: 0, y: 0, scale: 1, rotate: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5,
});

export const DEFAULT_TEXT = () => ({
  content: '标题文字',
  font: 'system-ui, "Microsoft YaHei UI", sans-serif',
  size: 96,
  weight: 700,
  color: '#ffffff',
  align: 'center',
  lineHeight: 1.2,
  letterSpacing: 0,
  stroke: '#000000',
  strokeWidth: 0,
  shadow: 0.35,
  bg: 'transparent',
  bgPad: 0.4,
  anim: 'none',
  x: 0.5,
  y: 0.5,
  maxWidth: 0.86,
});

export function createProject(name = '未命名项目') {
  const v1 = uid('trk');
  const v2 = uid('trk');
  const a1 = uid('trk');
  const a2 = uid('trk');
  return {
    schema: SCHEMA_VERSION,
    app: 'DreikanterCut',
    version: APP_VERSION,
    id: uid('prj'),
    name,
    createdAt: Date.now(),
    modifiedAt: Date.now(),
    fps: 30,
    width: 1920,
    height: 1080,
    sampleRate: 48000,
    media: [],
    tracks: [
      { id: v2, kind: 'video', name: 'V2', label: '叠加层', height: 56, muted: false, hidden: false, locked: false, solo: false },
      { id: v1, kind: 'video', name: 'V1', label: '主画面', height: 72, muted: false, hidden: false, locked: false, solo: false },
      { id: a1, kind: 'audio', name: 'A1', label: '主音频', height: 54, muted: false, hidden: false, locked: false, solo: false },
      { id: a2, kind: 'audio', name: 'A2', label: '音乐', height: 54, muted: false, hidden: false, locked: false, solo: false },
    ],
    clips: [],
    markers: [],
    inPoint: null,
    outPoint: null,
    settings: {
      snap: true,
      ripple: false,
      autoSave: true,
      previewScale: 0.5,
      showWaveform: true,
      showThumbs: true,
    },
  };
}

export function createClip(kind, patch = {}) {
  const base = {
    id: uid('clp'),
    kind,
    trackId: null,
    name: 'clip',
    start: 0,
    duration: 4,
    inPoint: 0,
    speed: 1,
    mediaId: null,
    volume: 1,
    pan: 0,
    fadeIn: 0,
    fadeOut: 0,
    transform: DEFAULT_TRANSFORM(),
    crop: { l: 0, t: 0, r: 0, b: 0 },
    effects: [],
    transitionIn: null,
    kf: {},
    groupId: null,
    label: '',
  };
  if (kind === 'text') base.text = DEFAULT_TEXT();
  if (kind === 'solid') base.solid = '#101418';
  if (kind === 'video' || kind === 'audio' || kind === 'image') base.name = '媒体';
  const clip = Object.assign(base, patch);
  if (patch.transform) clip.transform = Object.assign(DEFAULT_TRANSFORM(), patch.transform);
  if (patch.kf) clip.kf = patch.kf;
  return clip;
}

export function normalizeProject(raw) {
  if (!raw || typeof raw !== 'object') return createProject();
  const p = raw;
  if (!Array.isArray(p.tracks) || !p.tracks.length) {
    const fresh = createProject(p.name);
    p.tracks = fresh.tracks;
  }
  p.clips = Array.isArray(p.clips) ? p.clips : [];
  p.media = Array.isArray(p.media) ? p.media : [];
  p.markers = Array.isArray(p.markers) ? p.markers : [];
  p.fps = isNum(p.fps) && p.fps > 0 ? p.fps : 30;
  p.width = isNum(p.width) ? p.width : 1920;
  p.height = isNum(p.height) ? p.height : 1080;
  p.schema = SCHEMA_VERSION;
  p.app = 'DreikanterCut';
  p.version = p.version || APP_VERSION;
  p.settings = Object.assign(
    { snap: true, ripple: false, autoSave: true, previewScale: 0.5, showWaveform: true, showThumbs: true },
    p.settings || {},
  );
  for (const t of p.tracks) {
    t.kind = t.kind === 'audio' ? 'audio' : 'video';
    t.height = isNum(t.height) ? t.height : t.kind === 'audio' ? 54 : 64;
    if (!t.name) t.name = t.kind === 'audio' ? 'A' : 'V';
  }
  for (const c of p.clips) {
    if (!CLIP_KINDS.includes(c.kind)) c.kind = 'video';
    c.start = Math.max(0, isNum(c.start) ? c.start : 0);
    c.duration = Math.max(0.02, isNum(c.duration) ? c.duration : 1);
    c.inPoint = Math.max(0, isNum(c.inPoint) ? c.inPoint : 0);
    c.speed = isNum(c.speed) && c.speed > 0 ? c.speed : 1;
    c.transform = Object.assign(DEFAULT_TRANSFORM(), c.transform || {});
    c.crop = Object.assign({ l: 0, t: 0, r: 0, b: 0 }, c.crop || {});
    c.effects = Array.isArray(c.effects) ? c.effects : [];
    c.kf = c.kf && typeof c.kf === 'object' ? c.kf : {};
    if (c.kind === 'text') c.text = Object.assign(DEFAULT_TEXT(), c.text || {});
    c.volume = isNum(c.volume) ? c.volume : 1;
  }
  return p;
}

/* --------------------------------------------------------------- 查询 ---- */

export const trackById = (p, id) => p.tracks.find((t) => t.id === id) || null;
export const clipById = (p, id) => p.clips.find((c) => c.id === id) || null;
export const clipsOf = (p, trackId) => p.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
export const clipEnd = (c) => c.start + c.duration;
export const isAudible = (c) => c.kind === 'audio' || c.kind === 'video';
export const isVisual = (c) => c.kind !== 'audio';

export function trackIndex(p, trackId) { return p.tracks.findIndex((t) => t.id === trackId); }

/** 渲染顺序：轨道数组尾部是画面的最底层，因此从尾部往前绘制 */
export function visualTracks(p) {
  return p.tracks.filter((t) => t.kind === 'video' && !t.hidden);
}
export function audibleTracks(p) {
  const anySolo = p.tracks.some((t) => t.solo);
  return p.tracks.filter((t) => !t.muted && (!anySolo || t.solo));
}

/** 某时刻某轨道上的片段（重叠时取最上层，即后加入者优先） */
export function clipAtTime(p, trackId, t) {
  let found = null;
  for (const c of p.clips) {
    if (c.trackId !== trackId) continue;
    if (t >= c.start - 1e-6 && t < c.start + c.duration - 1e-6) found = c;
  }
  return found;
}

export function contentEnd(p) {
  let end = 0;
  for (const c of p.clips) end = Math.max(end, clipEnd(c));
  return end;
}

export function projectRange(p) {
  const end = contentEnd(p);
  const a = p.inPoint == null ? 0 : clamp(p.inPoint, 0, end);
  const b = p.outPoint == null ? end : clamp(p.outPoint, a, end);
  return { start: a, end: b, duration: Math.max(0, b - a) };
}

/* ------------------------------------------------------- 路径式属性访问 ---- */

export function getByPath(obj, path) {
  if (!path) return undefined;
  const parts = path.split('.');
  let cur = obj;
  for (const k of parts) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

export function setByPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] == null || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

/* ------------------------------------------------------------ 关键帧 ---- */

export const EASES = ['linear', 'in', 'out', 'inout', 'hold', 'back'];

export function easeFn(name) {
  switch (name) {
    case 'in': return (t) => t * t;
    case 'out': return (t) => 1 - (1 - t) * (1 - t);
    case 'inout': return (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    case 'hold': return () => 0;
    case 'back': return (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
    default: return (t) => t;
  }
}

/** 关键帧数组按 t 升序；插值使用「后一帧的缓动」 */
export function sampleKF(list, t) {
  if (!Array.isArray(list) || !list.length) return null;
  const n = list.length;
  if (n === 1) return list[0].v;
  if (t <= list[0].t) return list[0].v;
  if (t >= list[n - 1].t) return list[n - 1].v;
  let i = 0;
  // 二分
  let lo = 0, hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].t <= t) { i = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const a = list[i];
  const b = list[i + 1] || a;
  const span = b.t - a.t;
  const u = span <= 1e-6 ? 0 : (t - a.t) / span;
  const e = easeFn(b.e || 'linear')(clamp(u, 0, 1));
  if (typeof a.v === 'number' && typeof b.v === 'number') return a.v + (b.v - a.v) * e;
  return u < 0.5 ? a.v : b.v;
}

export const hasKF = (clip, path) => Array.isArray(clip.kf?.[path]) && clip.kf[path].length > 0;

/** 取片段某时刻的属性值（含关键帧） */
export function clipProp(clip, path, tLocal) {
  const list = clip.kf && clip.kf[path];
  if (Array.isArray(list) && list.length) {
    const v = sampleKF(list, tLocal);
    if (v != null) return v;
  }
  const base = getByPath(clip, path);
  return base;
}

/** 把一个数值写入 clip（无关键帧时直接改属性，有关键帧时写入当前时间的关键帧） */
export function setClipProp(clip, path, value, tLocal, { autoKey = false } = {}) {
  if (autoKey || hasKF(clip, path)) {
    if (!clip.kf[path]) clip.kf[path] = [];
    const list = clip.kf[path];
    const eps = 1e-3;
    const hit = list.find((k) => Math.abs(k.t - tLocal) < eps);
    if (hit) hit.v = value;
    else list.push({ t: Math.max(0, tLocal), v: value, e: 'linear' });
    list.sort((a, b) => a.t - b.t);
  } else {
    setByPath(clip, path, value);
  }
}

export function toggleKFAt(clip, path, tLocal) {
  if (!clip.kf[path]) clip.kf[path] = [];
  const list = clip.kf[path];
  const eps = 1e-3;
  const idx = list.findIndex((k) => Math.abs(k.t - tLocal) < eps);
  if (idx >= 0) {
    list.splice(idx, 1);
    if (!list.length) delete clip.kf[path];
    return false;
  }
  const v = getByPath(clip, path);
  list.push({ t: Math.max(0, tLocal), v: typeof v === 'number' ? v : 0, e: 'linear' });
  list.sort((a, b) => a.t - b.t);
  return true;
}

/** 时间轴变换后，裁剪关键帧到 [from, to) 区间并平移 */
export function sliceKF(list, from, to) {
  if (!Array.isArray(list) || !list.length) return [];
  const out = [];
  const valueAt = (t) => sampleKF(list, t);
  const a = valueAt(from);
  const b = valueAt(to);
  out.push({ t: 0, v: a, e: list[0].e || 'linear' });
  for (const k of list) {
    if (k.t > from + 1e-4 && k.t < to - 1e-4) out.push({ t: k.t - from, v: k.v, e: k.e || 'linear' });
  }
  // 末端帧仅当原列表末尾正好落在裁剪点时才重复，避免曲线失真
  const lastOriginal = list[list.length - 1];
  if (Math.abs(lastOriginal.t - to) < 1e-4) out.push({ t: to - from, v: b, e: lastOriginal.e || 'linear' });
  out.sort((x, y) => x.t - y.t);
  // 去重
  const dedup = [];
  for (const k of out) {
    if (dedup.length && Math.abs(dedup[dedup.length - 1].t - k.t) < 1e-3) dedup[dedup.length - 1] = k;
    else dedup.push(k);
  }
  return dedup;
}

export function sliceKeyframes(kf, from, to) {
  const out = {};
  for (const path in kf) {
    const s = sliceKF(kf[path], from, to);
    if (s.length) out[path] = s;
  }
  return out;
}

/* --------------------------------------------------------------- 几何 ---- */

export function sourceTime(clip, tl) {
  return clip.inPoint + Math.max(0, tl - clip.start) * (clip.speed || 1);
}

export function sourceDuration(clip) {
  return clip.duration * (clip.speed || 1);
}

/** 源画面按 contain 适配到项目画布 */
export function fitRect(sw, sh, cw, ch, mode = 'contain') {
  if (!sw || !sh) return { x: 0, y: 0, w: cw, h: ch };
  const s = mode === 'cover' ? Math.max(cw / sw, ch / sh) : Math.min(cw / sw, ch / sh);
  const w = sw * s, h = sh * s;
  return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
}

/** 片段名称（自动生成友好名称） */
export function clipDisplayName(clip, media) {
  if (clip.label) return clip.label;
  if (clip.kind === 'text') return clip.text?.content?.split('\n')[0]?.slice(0, 26) || '文字';
  if (clip.kind === 'solid') return '纯色';
  if (clip.kind === 'image') return clip.name || '图片';
  const m = media?.find?.((x) => x.id === clip.mediaId);
  return m ? m.name : clip.name || '片段';
}

/** 淡入淡出包络（返回 0..1 增益） */
export function fadeGain(clip, tLocal) {
  let g = 1;
  const fi = clip.fadeIn || 0;
  const fo = clip.fadeOut || 0;
  if (fi > 0 && tLocal < fi) g *= clamp(tLocal / fi, 0, 1);
  if (fo > 0 && tLocal > clip.duration - fo) g *= clamp((clip.duration - tLocal) / fo, 0, 1);
  return g;
}

/** 音量（含关键帧与淡入淡出） */
export function clipGain(clip, tLocal) {
  const base = clipProp(clip, 'volume', tLocal) ?? 1;
  return clamp(base, 0, 4) * fadeGain(clip, tLocal);
}

export function markerAt(p, t, tol = 1 / 60) {
  return p.markers.find((m) => Math.abs(m.t - t) < tol) || null;
}

export function addMarker(p, t, color = '#5b8fb9', text = '') {
  const m = { id: uid('mk'), t: Math.max(0, t), color, text };
  p.markers.push(m);
  p.markers.sort((a, b) => a.t - b.t);
  return m;
}
