/**
 * 时间线操作。所有修改项目结构的动作都集中在这里，
 * 便于统一处理重叠、波纹、关键帧重映射。
 */
import { uid, clamp } from './util.js';
import {
  createClip, clipEnd, clipsOf, clipById, sliceKeyframes, contentEnd,
  trackById, DEFAULT_TRANSFORM, DEFAULT_TEXT, getByPath, setByPath,
} from './model.js';

const MIN_DUR = 1 / 60;
const EPS = 1e-6;

/* ------------------------------------------------------------ 吸附辅助 ---- */

export function snapPoints(project, playhead, excludeIds = new Set()) {
  const pts = [0, playhead];
  for (const c of project.clips) {
    if (excludeIds.has(c.id)) continue;
    pts.push(c.start, c.start + c.duration);
  }
  for (const m of project.markers) pts.push(m.t);
  if (project.inPoint != null) pts.push(project.inPoint);
  if (project.outPoint != null) pts.push(project.outPoint);
  return pts;
}

export function snapTime(t, points, pxPerSec, thresholdPx = 8) {
  const tol = thresholdPx / Math.max(1, pxPerSec);
  let best = null;
  let bestD = tol;
  for (const p of points) {
    const d = Math.abs(p - t);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best == null ? { time: t, snapped: false } : { time: best, snapped: true };
}

/* ------------------------------------------------------------- 片段创建 ---- */

export function maxSourceDuration(project, pool, clip) {
  if (!clip.mediaId) return Infinity;
  const item = pool?.get?.(clip.mediaId);
  if (!item || !item.duration) return Infinity;
  const remain = Math.max(0, item.duration - clip.inPoint);
  return remain / (clip.speed || 1);
}

export function findTrackFor(project, kind) {
  const want = kind === 'audio' ? 'audio' : 'video';
  const list = project.tracks.filter((t) => t.kind === want && !t.locked);
  return list[0] || project.tracks[0] || null;
}

export function placeClip(project, clip, { overwrite = true } = {}) {
  clip.duration = Math.max(MIN_DUR, clip.duration);
  clip.start = Math.max(0, clip.start);
  if (!overwrite) {
    project.clips.push(clip);
    return clip;
  }
  const cs = clip.start, ce = clip.start + clip.duration;
  const victims = [];
  for (const o of project.clips) {
    if (o.trackId !== clip.trackId || o.id === clip.id) continue;
    const os = o.start, oe = o.start + o.duration;
    if (oe <= cs + EPS || os >= ce - EPS) continue;
    victims.push(o);
  }
  for (const o of victims) {
    const os = o.start, oe = o.start + o.duration;
    const coveredLeft = os >= cs - EPS;
    const coveredRight = oe <= ce + EPS;
    if (coveredLeft && coveredRight) {
      project.clips = project.clips.filter((c) => c.id !== o.id);
    } else if (os < cs && oe > ce) {
      // 被中间切开：保留左右两段
      const right = deepCopyClip(o);
      right.id = uid('clp');
      right.start = ce;
      right.inPoint = o.inPoint + (ce - os) * (o.speed || 1);
      right.duration = oe - ce;
      right.kf = sliceKeyframes(o.kf || {}, ce - os, oe - os);
      right.transitionIn = null;
      trimRight(o, cs);
      project.clips.push(right);
    } else if (os < cs) {
      trimRight(o, cs);
    } else {
      trimLeft(o, ce);
    }
  }
  project.clips.push(clip);
  return clip;
}

export function deepCopyClip(clip) {
  const c = JSON.parse(JSON.stringify(clip));
  c.id = uid('clp');
  return c;
}

/** 拖动结束后重新落位，处理与相邻片段的重叠（覆盖式） */
export function finalizePlacement(project, clip) {
  project.clips = project.clips.filter((c) => c.id !== clip.id);
  placeClip(project, clip);
  return clip;
}

/* --------------------------------------------------------------- 裁剪 ---- */

export function trimRight(clip, newEnd) {
  const dur = Math.max(MIN_DUR, newEnd - clip.start);
  if (clip.kf && Object.keys(clip.kf).length) clip.kf = sliceKeyframes(clip.kf, 0, dur);
  clip.duration = dur;
  if (clip.fadeIn > dur) clip.fadeIn = 0;
  if (clip.fadeOut > dur) clip.fadeOut = 0;
  if (clip.transitionIn && clip.transitionIn.duration > dur) clip.transitionIn.duration = Math.max(0.1, dur / 2);
  return clip;
}

export function trimLeft(clip, newStart) {
  const delta = newStart - clip.start; // >0 向内裁，<0 向外拉
  const dur = clip.duration - delta;
  if (dur < MIN_DUR) return clip;
  const speed = clip.speed || 1;
  clip.inPoint = Math.max(0, clip.inPoint + delta * speed);
  if (clip.kf && Object.keys(clip.kf).length) {
    clip.kf = delta > 0 ? sliceKeyframes(clip.kf, delta, clip.duration) : shiftKeyframes(clip.kf, -delta);
  }
  clip.start = Math.max(0, newStart);
  clip.duration = dur;
  return clip;
}

function shiftKeyframes(kf, dt) {
  const out = {};
  for (const path in kf) {
    const list = kf[path].map((k) => ({ ...k, t: Math.max(0, k.t + dt) }));
    out[path] = list;
  }
  return out;
}

/* ------------------------------------------------------------- 放置片段 ---- */

export function addMediaClip(store, pool, media, { trackId = null, start = 0 } = {}) {
  const p = store.project;
  let track = trackId ? trackById(p, trackId) : null;
  if (!track || track.locked) {
    track = p.tracks.find((t) => t.kind === (media.kind === 'audio' ? 'audio' : 'video') && !t.locked)
      || p.tracks.find((t) => t.kind === (media.kind === 'audio' ? 'audio' : 'video'))
      || p.tracks[0];
  }
  if (!track) return null;
  const kind = media.kind === 'audio' ? 'audio' : media.kind === 'image' ? 'image' : 'video';
  const dur = kind === 'image' ? 5 : Math.max(0.2, media.duration || 5);
  const clip = createClip(kind, {
    trackId: track.id,
    mediaId: media.id,
    name: media.name,
    start: Math.max(0, start),
    duration: kind === 'image' ? 5 : dur,
    inPoint: 0,
  });
  store.begin('插入片段');
  placeClip(p, clip);
  store.select([clip.id]);
  store.activeTrackId = track.id;
  store.commit();
  return clip;
}

export function addTextClip(store, { start = null, trackId = null, content = '标题文字' } = {}) {
  const p = store.project;
  const t = start == null ? store.playhead : start;
  const track = (trackId && trackById(p, trackId)) || findTrackFor(p, 'video');
  if (!track) return null;
  const clip = createClip('text', {
    trackId: track.id,
    start: Math.max(0, t),
    duration: 4,
    name: content,
    text: { ...DEFAULT_TEXT(), content },
  });
  store.begin('添加文字');
  placeClip(p, clip);
  store.select([clip.id]);
  store.commit();
  return clip;
}

export function addSolidClip(store, { start = null, trackId = null, color = '#101418' } = {}) {
  const p = store.project;
  const t = start == null ? store.playhead : start;
  const track = (trackId && trackById(p, trackId)) || findTrackFor(p, 'video');
  if (!track) return null;
  const clip = createClip('solid', {
    trackId: track.id,
    start: Math.max(0, t),
    duration: 4,
    name: '纯色',
    solid: color,
  });
  store.begin('添加纯色');
  placeClip(p, clip);
  store.select([clip.id]);
  store.commit();
  return clip;
}

/* --------------------------------------------------------------- 分割 ---- */

export function splitAt(store, time, clipIds = null) {
  const p = store.project;
  const targets = (clipIds ? p.clips.filter((c) => clipIds.includes(c.id)) : p.clips.filter((c) => store.selection.has(c.id)));
  const list = (targets.length ? targets : p.clips).filter(
    (c) => time > c.start + MIN_DUR && time < c.start + c.duration - MIN_DUR,
  );
  if (!list.length) return 0;
  store.begin('分割');
  let n = 0;
  for (const clip of list) {
    const delta = time - clip.start;
    const right = deepCopyClip(clip);
    right.start = time;
    right.inPoint = clip.inPoint + delta * (clip.speed || 1);
    right.duration = clip.duration - delta;
    right.kf = sliceKeyframes(clip.kf || {}, delta, clip.duration);
    right.transitionIn = null;
    right.fadeIn = 0;
    const leftKf = sliceKeyframes(clip.kf || {}, 0, delta);
    clip.kf = leftKf;
    clip.duration = delta;
    clip.transitionIn = null;
    p.clips.push(right);
    n++;
  }
  store.select(list.map((c) => c.id));
  store.commit();
  return n;
}

/* --------------------------------------------------------------- 删除 ---- */

export function deleteClips(store, ids = null, { ripple = null } = {}) {
  const p = store.project;
  const sel = ids || Array.from(store.selection);
  if (!sel.length) return 0;
  const useRipple = ripple == null ? p.settings.ripple : ripple;
  store.begin(useRipple ? '波纹删除' : '删除片段');
  const removed = p.clips.filter((c) => sel.includes(c.id));
  if (!removed.length) { store.commit(); return 0; }
  p.clips = p.clips.filter((c) => !sel.includes(c.id));
  if (useRipple) {
    const byTrack = new Map();
    for (const c of removed) {
      if (!byTrack.has(c.trackId)) byTrack.set(c.trackId, []);
      byTrack.get(c.trackId).push(c);
    }
    for (const [trackId, list] of byTrack) {
      list.sort((a, b) => a.start - b.start);
      let shift = 0;
      for (const r of list) {
        const left = r.start - shift;
        const len = r.duration;
        for (const c of p.clips) {
          if (c.trackId !== trackId) continue;
          if (c.start >= left - EPS) c.start = Math.max(0, c.start - len);
        }
        shift += len;
      }
    }
  }
  store.selection.clear();
  store.commit();
  return removed.length;
}

/* ------------------------------------------------------------- 移动等 ---- */

export function moveClipTo(store, clipId, { start, trackId }) {
  const p = store.project;
  const clip = clipById(p, clipId);
  if (!clip) return;
  const target = trackId ? trackById(p, trackId) : null;
  const track = target && !target.locked ? target : null;
  const oldStart = clip.start;
  const oldTrack = clip.trackId;
  clip.start = Math.max(0, start);
  if (track) clip.trackId = track.id;
  if (oldStart === clip.start && oldTrack === clip.trackId) return;
  // 重新插入以处理重叠
  p.clips = p.clips.filter((c) => c.id !== clip.id);
  placeClip(p, clip);
  store.live('移动片段');
}

export function duplicateClips(store, ids = null, { offset = null } = {}) {
  const p = store.project;
  const sel = ids || Array.from(store.selection);
  if (!sel.length) return [];
  store.begin('复制片段');
  const src = p.clips.filter((c) => sel.includes(c.id)).sort((a, b) => a.start - b.start);
  const minStart = Math.min(...src.map((c) => c.start));
  const maxEnd = Math.max(...src.map((c) => clipEnd(c)));
  const shift = offset == null ? Math.max(0.2, maxEnd - minStart) : offset;
  const out = [];
  for (const c of src) {
    const n = deepCopyClip(c);
    n.start = c.start + shift;
    placeClip(p, n);
    out.push(n);
  }
  store.select(out.map((c) => c.id));
  store.commit();
  return out;
}

/* ------------------------------------------------------------- 剪贴板 ---- */

let clipboard = [];

export function copyToClipboard(store, cut = false) {
  const sel = store.selectedClips();
  if (!sel.length) return 0;
  clipboard = sel.map((c) => JSON.parse(JSON.stringify(c)));
  if (cut) deleteClips(store, sel.map((c) => c.id));
  return clipboard.length;
}

export function clipboardCount() { return clipboard.length; }

export function pasteFromClipboard(store, { at = null, trackId = null } = {}) {
  if (!clipboard.length) return [];
  const p = store.project;
  const t = at == null ? store.playhead : at;
  const base = Math.min(...clipboard.map((c) => c.start));
  store.begin('粘贴片段');
  const out = [];
  for (const c of clipboard) {
    const n = deepCopyClip(c);
    const targetTrack = trackId ? trackById(p, trackId) : trackById(p, c.trackId) || findTrackFor(p, c.kind === 'audio' ? 'audio' : 'video');
    if (!targetTrack) continue;
    n.trackId = targetTrack.id;
    n.start = Math.max(0, t + (c.start - base));
    placeClip(p, n);
    out.push(n);
  }
  store.select(out.map((c) => c.id));
  store.commit();
  return out;
}

/* ------------------------------------------------------------- 转场 ---- */

export function addTransition(store, clipId, typeId, duration = 0.6) {
  const p = store.project;
  const clip = clipById(p, clipId);
  if (!clip) return null;
  const trackClips = clipsOf(p, clip.trackId);
  const idx = trackClips.findIndex((c) => c.id === clip.id);
  store.begin('添加转场');
  const prev = trackClips[idx - 1];
  const maxDur = prev
    ? Math.min(clip.duration, prev.duration) * 0.9
    : Math.min(clip.duration * 0.5, 2);
  clip.transitionIn = { type: typeId, duration: clamp(duration, 0.08, Math.max(0.1, maxDur)) };
  // 让两段贴边，转场才有意义
  if (prev) {
    const gap = clip.start - clipEnd(prev);
    if (Math.abs(gap) > 1e-4) {
      clip.start = clipEnd(prev);
    }
  }
  store.commit();
  return clip.transitionIn;
}

export function removeTransition(store, clipId) {
  const clip = clipById(store.project, clipId);
  if (!clip || !clip.transitionIn) return;
  store.begin('移除转场');
  clip.transitionIn = null;
  store.commit();
}

/* ------------------------------------------------------------- 特效 ---- */

export function addEffectTo(store, ids, effectInstance, { index = -1 } = {}) {
  const p = store.project;
  const list = (ids || Array.from(store.selection)).map((id) => clipById(p, id)).filter(Boolean);
  if (!list.length || !effectInstance) return;
  store.begin('添加特效');
  for (const c of list) {
    const fx = JSON.parse(JSON.stringify(effectInstance));
    fx.id = uid('fx');
    if (index < 0 || index >= c.effects.length) c.effects.push(fx);
    else c.effects.splice(index, 0, fx);
  }
  store.commit();
}

export function removeEffect(store, clipId, fxId) {
  const clip = clipById(store.project, clipId);
  if (!clip) return;
  store.begin('移除特效');
  clip.effects = clip.effects.filter((f) => f.id !== fxId);
  store.commit();
}

export function moveEffect(store, clipId, fxId, dir) {
  const clip = clipById(store.project, clipId);
  if (!clip) return;
  const i = clip.effects.findIndex((f) => f.id === fxId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= clip.effects.length) return;
  store.begin('调整特效顺序');
  const [fx] = clip.effects.splice(i, 1);
  clip.effects.splice(j, 0, fx);
  store.commit();
}

/* ------------------------------------------------------------- 轨道 ---- */

export function addTrack(store, kind = 'video') {
  const p = store.project;
  const sameKind = p.tracks.filter((t) => t.kind === kind);
  const n = sameKind.length + 1;
  const track = {
    id: uid('trk'),
    kind,
    name: `${kind === 'audio' ? 'A' : 'V'}${n}`,
    label: '',
    height: kind === 'audio' ? 54 : 64,
    muted: false,
    hidden: false,
    locked: false,
    solo: false,
  };
  store.begin('添加轨道');
  if (kind === 'video') {
    const firstVideoIdx = p.tracks.findIndex((t) => t.kind === 'video');
    p.tracks.splice(firstVideoIdx < 0 ? 0 : firstVideoIdx, 0, track);
  } else {
    p.tracks.push(track);
  }
  store.activeTrackId = track.id;
  store.commit();
  return track;
}

export function removeTrack(store, trackId) {
  const p = store.project;
  if (p.tracks.length <= 1) return false;
  const track = trackById(p, trackId);
  if (!track) return false;
  store.begin('删除轨道');
  p.clips = p.clips.filter((c) => c.trackId !== trackId);
  p.tracks = p.tracks.filter((t) => t.id !== trackId);
  for (const id of Array.from(store.selection)) if (!clipById(p, id)) store.selection.delete(id);
  if (store.activeTrackId === trackId) store.activeTrackId = p.tracks[0]?.id || null;
  store.commit();
  return true;
}

export function setTrackFlag(store, trackId, key, value) {
  const p = store.project;
  const track = trackById(p, trackId);
  if (!track) return;
  store.begin(`轨道${key}`);
  track[key] = value;
  store.commit();
}

/* ------------------------------------------------------------- 其它 ---- */

export function setClipSpeed(store, ids, speed) {
  const p = store.project;
  const list = (ids || Array.from(store.selection)).map((id) => clipById(p, id)).filter(Boolean);
  if (!list.length) return;
  store.begin('修改速度');
  for (const c of list) {
    const sp = clamp(speed, 0.05, 16);
    const srcConsumed = c.duration * (c.speed || 1);
    c.speed = sp;
    c.duration = Math.max(MIN_DUR, srcConsumed / sp);
  }
  // 时长变化可能压到相邻片段，重新落位以保持「覆盖即切割」的规则
  for (const c of list) finalizePlacement(p, c);
  store.commit();
}

export function setClipRange(store, clipId, { start, duration }) {
  const clip = clipById(store.project, clipId);
  if (!clip) return;
  if (start != null) trimLeft(clip, start);
  if (duration != null) trimRight(clip, clip.start + duration);
  store.live('调整时长');
}

export function alignClips(store, ids, mode, refValue = null) {
  const p = store.project;
  const list = (ids || Array.from(store.selection)).map((id) => clipById(p, id)).filter(Boolean);
  if (!list.length) return;
  store.begin('对齐片段');
  if (mode === 'start') {
    const v = refValue == null ? Math.min(...list.map((c) => c.start)) : refValue;
    for (const c of list) c.start = v;
  } else if (mode === 'end') {
    const v = refValue == null ? Math.max(...list.map((c) => clipEnd(c))) : refValue;
    for (const c of list) c.start = Math.max(0, v - c.duration);
  } else if (mode === 'playhead') {
    for (const c of list) c.start = store.playhead;
  } else if (mode === 'sequence') {
    let t = refValue == null ? Math.min(...list.map((c) => c.start)) : refValue;
    for (const c of list.sort((a, b) => a.start - b.start)) {
      c.start = t;
      t += c.duration;
    }
  }
  store.commit();
}

export function rippleToGaps(store) {
  const p = store.project;
  store.begin('自动排列');
  for (const track of p.tracks) {
    const list = clipsOf(p, track.id);
    let t = 0;
    for (const c of list) {
      c.start = t;
      t += c.duration;
    }
  }
  store.commit();
}

export function addMarkerAt(store, t = null) {
  const p = store.project;
  const time = t == null ? store.playhead : t;
  store.begin('添加标记');
  p.markers.push({ id: uid('mk'), t: Math.max(0, time), color: '#5b8fb9', text: '' });
  p.markers.sort((a, b) => a.t - b.t);
  store.commit();
}

export function removeMarkerAt(store, time) {
  const p = store.project;
  store.begin('删除标记');
  p.markers = p.markers.filter((m) => Math.abs(m.t - time) > 0.02);
  store.commit();
}

export function setInOut(store, which, time = null) {
  const p = store.project;
  const t = time == null ? store.playhead : time;
  store.begin('设置入出点');
  const end = contentEnd(p) || 1;
  if (which === 'in') p.inPoint = clamp(t, 0, end);
  else if (which === 'out') p.outPoint = clamp(t, 0, end);
  else { p.inPoint = null; p.outPoint = null; }
  store.commit();
}

export function resetTransform(store, ids = null) {
  const p = store.project;
  const list = (ids || Array.from(store.selection)).map((id) => clipById(p, id)).filter(Boolean);
  store.begin('重置变换');
  for (const c of list) {
    c.transform = DEFAULT_TRANSFORM();
    c.crop = { l: 0, t: 0, r: 0, b: 0 };
    for (const k of Object.keys(c.kf || {})) if (k.startsWith('transform.')) delete c.kf[k];
  }
  store.commit();
}
