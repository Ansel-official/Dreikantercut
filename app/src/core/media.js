/**
 * 媒体池：导入、探测、缩略图、波形、播放用元素调度。
 * 预览与导出都以 clip.id 为键分配 <video>/<audio> 元素，避免同源重叠时串帧。
 */
import { Emitter, clamp, uid } from './util.js';
import { audibleTracks, sourceTime, clipGain } from './model.js';

export const MEDIA_EXT = {
  video: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'ogv', 'ts', 'mts'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'weba'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg'],
};

const MAX_VOICES = 18;
const PEAK_BUCKETS = 1600;

export function kindOf(file) {
  const type = (file.type || '').toLowerCase();
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('image/')) return 'image';
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (MEDIA_EXT.video.includes(ext)) return 'video';
  if (MEDIA_EXT.audio.includes(ext)) return 'audio';
  if (MEDIA_EXT.image.includes(ext)) return 'image';
  return null;
}

export class MediaPool extends Emitter {
  constructor(store) {
    super();
    this.store = store;
    this.voices = new Map(); // clip.id -> voice
    this.order = [];
    this.images = new Map();
    this.blobs = new Map(); // media.id -> Blob/File
    this.analysing = new Set();
    this.thumbQueue = [];
    this.thumbBusy = false;
    this.exportMode = false;
    this.masterGain = 1;
  }

  get project() { return this.store.project; }
  get items() { return this.project?.media || []; }
  get(id) { return this.items.find((m) => m.id === id) || null; }

  /* ------------------------------------------------------------ 导入 ---- */

  async addFiles(files, { silent = false } = {}) {
    const added = [];
    const errors = [];
    for (const file of files) {
      const kind = kindOf(file) || this._guessKind(file);
      if (!kind) { errors.push(`${file.name}：不支持的格式`); continue; }
      try {
        const item = await this._probeItem(file, kind);
        this.blobs.set(item.id, file);
        this.project.media.push(item);
        added.push(item);
        this.emit('media', item);
        // 异步补全缩略图与波形
        this._enrich(item, file);
      } catch (e) {
        console.error('[import]', file.name, e);
        errors.push(`${file.name}：${e.message || '读取失败'}`);
      }
    }
    if (added.length) {
      this.store.touchProject();
      if (!silent) {
        this.store.setStatus(`已导入 ${added.length} 个素材${errors.length ? `，${errors.length} 个失败` : ''}`, errors.length ? 'warn' : 'ok');
      }
      this.store.emit('media');
    }
    if (errors.length) this.emit('import-error', errors);
    return added;
  }

  _guessKind(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    for (const k in MEDIA_EXT) if (MEDIA_EXT[k].includes(ext)) return k;
    return null;
  }

  async _probeItem(file, kind) {
    const url = URL.createObjectURL(file);
    const base = {
      id: uid('med'),
      name: file.name.replace(/\.[^.]+$/, ''),
      file: file.name,
      kind,
      size: file.size,
      type: file.type || '',
      url,
      duration: kind === 'image' ? 5 : 0,
      width: 0,
      height: 0,
      hasAudio: kind === 'audio',
      thumb: null,
      thumbs: null,
      peaks: null,
      missing: false,
      addedAt: Date.now(),
    };
    if (kind === 'image') {
      const img = await loadImage(url);
      base.width = img.naturalWidth || img.width;
      base.height = img.naturalHeight || img.height;
      base.thumb = downscaleDataURL(img, 320);
      base.img = img;
      this.images.set(base.id, img);
      return base;
    }
    const probe = await probeAV(url, kind);
    base.duration = probe.duration || 0;
    base.width = probe.width || 0;
    base.height = probe.height || 0;
    base.hasAudio = kind === 'audio' || probe.hasAudio;
    return base;
  }

  async _enrich(item, file) {
    try {
      if (item.kind === 'video' && !item.thumb) {
        item.thumb = await captureThumb(item, Math.min(0.5, item.duration * 0.1));
        this.emit('media-update', item);
        this.store.emit('media');
      }
      if (item.kind === 'audio' || (item.kind === 'video' && file.size < 80 * 1024 * 1024 && item.hasAudio)) {
        const peaks = await analysePeaks(file, item.kind === 'video');
        if (peaks) { item.peaks = peaks; this.emit('media-update', item); }
      }
    } catch (e) {
      console.warn('[enrich]', item.name, e);
    }
  }

  /** 生成时间线胶片带（懒加载） */
  ensureThumbs(item) {
    if (!item || item.kind !== 'video' || item.thumbs || item._thumbPending) return;
    item._thumbPending = true;
    this.thumbQueue.push(item);
    this._drainThumbs();
  }

  async _drainThumbs() {
    if (this.thumbBusy) return;
    this.thumbBusy = true;
    while (this.thumbQueue.length) {
      const item = this.thumbQueue.shift();
      try {
        item.thumbs = await captureFilmstrip(item, 6);
        this.emit('media-update', item);
        this.store.emit('media');
      } catch (e) {
        item.thumbs = [];
      } finally {
        item._thumbPending = false;
      }
    }
    this.thumbBusy = false;
  }

  /* ------------------------------------------------------- 元素与帧 ---- */

  _touch(key) {
    const i = this.order.indexOf(key);
    if (i >= 0) this.order.splice(i, 1);
    this.order.push(key);
    while (this.order.length > MAX_VOICES) {
      const dropKey = this.order[0];
      const v = this.voices.get(dropKey);
      if (v && !v.pinned && (v.el.paused || this.order.length > MAX_VOICES)) {
        if (!v.el.paused) v.el.pause();
        v.el.removeAttribute('src');
        try { v.el.load(); } catch { }
        this.voices.delete(dropKey);
        this.order.shift();
      } else break;
    }
  }

  voiceFor(clip) {
    const item = this.get(clip.mediaId);
    if (!item) return null;
    let v = this.voices.get(clip.id);
    if (!v) {
      const el = document.createElement(item.kind === 'audio' ? 'audio' : 'video');
      el.src = item.url;
      el.preload = 'auto';
      el.playsInline = true;
      el.crossOrigin = 'anonymous';
      el.muted = false;
      el.volume = 0;
      // 与导出（AudioBufferSourceNode.playbackRate）保持一致：变速即变调
      el.preservesPitch = false;
      el.playbackRate = 1;
      v = { key: clip.id, el, mediaId: item.id, kind: item.kind, ready: false, want: null };
      const notify = () => this.store.emit('mediaready', { clipId: clip.id });
      el.addEventListener('loadedmetadata', () => {
        v.ready = true;
        if (v.want != null && Math.abs(el.currentTime - v.want) > 0.02) {
          try { el.currentTime = Math.max(0, v.want); } catch { }
        }
        notify();
      });
      el.addEventListener('loadeddata', notify);
      el.addEventListener('seeked', notify);
      el.addEventListener('canplay', notify);
      el.addEventListener('error', () => { v.error = (el.error && el.error.code) || -1; notify(); });
      v.want = Math.max(0, sourceTime(clip, this.store.playhead));
      this.voices.set(clip.id, v);
    }
    v.lastUsed = performance.now();
    this._touch(clip.id);
    return v;
  }

  /** 合成器取帧入口（同步） */
  frameFor(mediaId, srcTime, clip) {
    const item = this.get(mediaId);
    if (!item) return null;
    if (item.kind === 'image') {
      const img = this.images.get(mediaId) || item.img;
      if (!img) {
        const el = loadImage(item.url).then((i) => { this.images.set(mediaId, i); item.img = i; this.store.invalidate?.(); });
        void el;
        return null;
      }
      if (!img.complete && !img.naturalWidth) return null;
      return { source: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height };
    }
    let v = null;
    if (clip) v = this.voiceFor(clip);
    else v = this.voices.get(mediaId) || null;
    if (!v) return null;
    const el = v.el;
    if (el.readyState < 2) return null;
    const w = el.videoWidth || item.width || 16;
    const h = el.videoHeight || item.height || 9;
    return { source: el, width: w, height: h };
  }

  /* --------------------------------------------------------- 预览同步 ---- */

  sync(t, playing) {
    const project = this.project;
    if (!project) return;
    const active = new Map();
    const soloMode = project.tracks.some((tr) => tr.solo);
    for (const track of audibleTracks(project)) {
      const trackOn = !track.muted && (!soloMode || track.solo);
      if (!trackOn) continue;
      for (const c of project.clips) {
        if (c.trackId !== track.id) continue;
        if (t < c.start - 0.001 || t >= c.start + c.duration - 0.001) continue;
        if (!c.mediaId) continue;
        const item = this.get(c.mediaId);
        if (!item || item.kind === 'image') continue;
        active.set(c.id, { clip: c, gain: clipGain(c, t - c.start) * this.masterGain });
      }
    }

    for (const [key, v] of Array.from(this.voices)) {
      if (!active.has(key)) {
        if (!v.el.paused) v.el.pause();
        v.el.volume = 0;
      }
    }

    for (const [, { clip, gain }] of active) {
      const v = this.voiceFor(clip);
      if (!v) continue;
      const el = v.el;
      const expect = Math.max(0, sourceTime(clip, t));
      v.want = expect;
      if (el.readyState < 1) continue;
      const drift = Math.abs(el.currentTime - expect);
      if (drift > (playing ? 0.25 : 0.02)) {
        try { el.currentTime = expect; } catch { }
      }
      if (Math.abs(el.playbackRate - (clip.speed || 1)) > 1e-3) el.playbackRate = clip.speed || 1;
      if (playing) {
        el.volume = clamp(gain, 0, 1);
        el.muted = gain <= 0.001;
        if (el.paused) {
          const p = el.play();
          if (p && p.catch) p.catch(() => { });
        }
      } else {
        el.volume = 0;
        if (!el.paused) el.pause();
      }
    }
  }

  pauseAll() {
    for (const [, v] of this.voices) {
      if (!v.el.paused) v.el.pause();
      v.el.volume = 0;
    }
  }

  /* ------------------------------------------------------------ 导出 ---- */

  /** 导出：把某个片段的画面精确 seek 到目标时间 */
  async seekClipFrame(clip, timelineTime, { timeout = 2600 } = {}) {
    const item = this.get(clip.mediaId);
    if (!item || !item.url) return null;
    if (item.kind === 'image') return this.frameFor(item.id, 0, clip);
    const v = this.voiceFor(clip);
    if (!v) return null;
    const el = v.el;
    el.muted = true;
    el.pause();
    const target = clamp(sourceTime(clip, timelineTime), 0, Math.max(0, (item.duration || el.duration || 0) - 0.001));
    if (el.readyState < 1) await waitEvent(el, 'loadedmetadata', timeout);
    if (Math.abs(el.currentTime - target) > 0.004) {
      const p = new Promise((resolve) => {
        let done = false;
        const finish = () => { if (done) return; done = true; el.removeEventListener('seeked', finish); resolve(); };
        el.addEventListener('seeked', finish);
        setTimeout(finish, timeout);
      });
      try { el.currentTime = target; } catch { }
      await p;
    }
    if (el.readyState < 2) {
      await Promise.race([waitEvent(el, 'loadeddata', 1200), new Promise((r) => setTimeout(r, 1200))]);
    }
    return this.frameFor(item.id, target, clip);
  }

  releaseExportVoices() {
    for (const [, v] of Array.from(this.voices)) {
      if (v.el.paused) {
        v.el.removeAttribute('src');
        try { v.el.load(); } catch { }
        this.voices.delete(v.key);
      }
    }
    this.order = [];
  }

  /* -------------------------------------------------------- 素材维护 ---- */

  remove(mediaId) {
    const p = this.project;
    const idx = p.media.findIndex((m) => m.id === mediaId);
    if (idx < 0) return;
    const item = p.media[idx];
    if (item.url) URL.revokeObjectURL(item.url);
    p.media.splice(idx, 1);
    this.blobs.delete(mediaId);
    this.images.delete(mediaId);
    for (const [key, v] of Array.from(this.voices)) {
      if (v.mediaId === mediaId) { v.el.removeAttribute('src'); this.voices.delete(key); }
    }
    // 关联片段一并删除
    p.clips = p.clips.filter((c) => c.mediaId !== mediaId);
    this.store.selection.clear();
    this.store.touchProject();
    this.store.emit('selection');
    this.store.emit('media');
    this.store.emit('clips');
  }

  async relink(mediaId, file) {
    const item = this.get(mediaId);
    if (!item) return false;
    try {
      const kind = kindOf(file) || item.kind;
      const fresh = await this._probeItem(file, kind);
      Object.assign(item, {
        name: item.name,
        file: file.name,
        url: fresh.url,
        size: file.size,
        duration: fresh.duration || item.duration,
        width: fresh.width || item.width,
        height: fresh.height || item.height,
        hasAudio: fresh.hasAudio,
        missing: false,
        thumb: fresh.thumb || item.thumb,
        thumbs: null,
      });
      this.blobs.set(item.id, file);
      if (kind === 'image') this.images.set(item.id, fresh.img);
      this.voiceDispose(item.id);
      this._enrich(item, file);
      this.store.touchProject();
      this.store.emit('media');
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  voiceDispose(mediaId) {
    for (const [key, v] of Array.from(this.voices)) {
      if (v.mediaId === mediaId) {
        if (!v.el.paused) v.el.pause();
        v.el.removeAttribute('src');
        this.voices.delete(key);
      }
    }
  }

  /** 项目加载后重建图片引用 */
  hydrate() {
    for (const item of this.items) {
      if (item.kind === 'image') {
        loadImage(item.url).then((img) => { this.images.set(item.id, img); item.img = img; this.store.emit('media'); }).catch(() => { item.missing = true; });
      }
    }
  }
}

/* ------------------------------------------------------------- 工具函数 ---- */

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = url;
  });
}

export function waitEvent(el, ev, timeout = 3000) {
  return new Promise((resolve) => {
    let done = false;
    const fin = () => { if (done) return; done = true; el.removeEventListener(ev, fin); resolve(); };
    el.addEventListener(ev, fin, { once: true });
    setTimeout(fin, timeout);
  });
}

function probeAV(url, kind) {
  return new Promise((resolve) => {
    const el = document.createElement(kind === 'audio' ? 'audio' : 'video');
    el.preload = 'metadata';
    el.src = url;
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      resolve(data);
      el.removeAttribute('src');
      try { el.load(); } catch { }
    };
    el.addEventListener('loadedmetadata', () => {
      done({
        duration: isFinite(el.duration) ? el.duration : 0,
        width: el.videoWidth || 0,
        height: el.videoHeight || 0,
        hasAudio: kind === 'audio' ? true : true,
      });
    });
    el.addEventListener('error', () => done({ duration: 0, width: 0, height: 0, hasAudio: kind === 'audio' }));
    setTimeout(() => done({ duration: 0, width: 0, height: 0, hasAudio: kind === 'audio' }), 6000);
  });
}

function downscaleDataURL(img, targetW) {
  const ratio = img.naturalWidth ? targetW / img.naturalWidth : 1;
  const w = Math.max(1, Math.round((img.naturalWidth || targetW) * Math.min(1, ratio)));
  const h = Math.max(1, Math.round((img.naturalHeight || targetW) * Math.min(1, ratio)));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', 0.72);
}

export async function captureThumb(item, at = 0.2) {
  const el = document.createElement('video');
  el.src = item.url;
  el.preload = 'auto';
  el.muted = true;
  el.playsInline = true;
  try {
    await waitEvent(el, 'loadeddata', 5000);
    const t = clamp(at, 0, Math.max(0, (item.duration || 1) - 0.05));
    if (Math.abs(el.currentTime - t) > 0.01) {
      const p = waitEvent(el, 'seeked', 4000);
      el.currentTime = t;
      await p;
    }
    const w = 320;
    const h = Math.max(1, Math.round((el.videoHeight || 9) / (el.videoWidth || 16) * w));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(el, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.7);
  } catch (e) {
    return null;
  } finally {
    el.removeAttribute('src');
    try { el.load(); } catch { }
  }
}

export async function captureFilmstrip(item, count = 6) {
  const el = document.createElement('video');
  el.src = item.url;
  el.preload = 'auto';
  el.muted = true;
  el.playsInline = true;
  const out = [];
  try {
    await waitEvent(el, 'loadeddata', 5000);
    const dur = item.duration || el.duration || 1;
    const w = 128;
    const h = Math.max(1, Math.round((el.videoHeight || 9) / (el.videoWidth || 16) * w));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    for (let i = 0; i < count; i++) {
      const t = (dur * (i + 0.5)) / count;
      const p = waitEvent(el, 'seeked', 3000);
      el.currentTime = clamp(t, 0, Math.max(0, dur - 0.05));
      await p;
      ctx.drawImage(el, 0, 0, w, h);
      out.push(c.toDataURL('image/jpeg', 0.5));
    }
  } catch (e) {
    /* 忽略 */
  } finally {
    el.removeAttribute('src');
    try { el.load(); } catch { }
  }
  return out;
}

/** 波形峰值：返回 0..1 的 Float32Array */
export async function analysePeaks(file, isVideo = false) {
  const buf = await file.arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  try {
    const audio = await ctx.decodeAudioData(buf.slice(0));
    const ch = audio.getChannelData(0);
    const buckets = new Float32Array(PEAK_BUCKETS);
    const step = Math.max(1, Math.floor(ch.length / PEAK_BUCKETS));
    for (let i = 0; i < PEAK_BUCKETS; i++) {
      let peak = 0;
      const start = i * step;
      const end = Math.min(ch.length, start + step);
      for (let j = start; j < end; j += 8) {
        const v = Math.abs(ch[j]);
        if (v > peak) peak = v;
      }
      buckets[i] = Math.min(1, peak);
    }
    return buckets;
  } catch (e) {
    return null;
  } finally {
    try { ctx.close(); } catch { }
  }
}
