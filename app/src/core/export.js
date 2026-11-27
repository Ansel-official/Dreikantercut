/**
 * 导出管线：WebCodecs(H.264/AAC) + 自写 MP4 封装；不支持时退回 MediaRecorder WebM。
 * 画面复用预览同一个合成器，保证所见即所得。
 */
import { Mp4Muxer, encodeWav } from './mp4.js';
import { clipGain, sourceTime, projectRange } from './model.js';

/* ------------------------------------------------------------- 能力探测 ---- */

export async function capabilities() {
  const out = {
    webcodecs: typeof window.VideoEncoder !== 'undefined',
    h264: false,
    aac: false,
    webm: typeof window.MediaRecorder !== 'undefined',
    gpu: false,
  };
  if (!out.webcodecs) return out;
  const probe = async (cfg, Enc) => {
    try {
      const r = await Enc.isConfigSupported(cfg);
      return !!r.supported;
    } catch { return false; }
  };
  out.h264 = await probe({ codec: 'avc1.42001f', width: 1280, height: 720, bitrate: 4000000, framerate: 30 }, window.VideoEncoder);
  out.aac = typeof window.AudioEncoder !== 'undefined'
    ? await probe({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 }, window.AudioEncoder)
    : false;
  return out;
}

export function pickAvcCodec(width, height, fps) {
  const px = width * height;
  if (px <= 1280 * 720) return 'avc1.42001f';        // Baseline 3.1
  if (px <= 1920 * 1080) return 'avc1.640028';       // High 4.0
  if (px <= 2560 * 1440) return 'avc1.640032';       // High 5.0
  if (px <= 3840 * 2160) return 'avc1.640033';       // High 5.1
  return 'avc1.640034';
}

/* ------------------------------------------------------------ 音频混音 ---- */

async function getDecodeContext() {
  if (!getDecodeContext._ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    getDecodeContext._ctx = new AC({ sampleRate: 48000 });
  }
  return getDecodeContext._ctx;
}

const decodeCache = new Map();

export async function decodeMediaAudio(pool, mediaId) {
  if (decodeCache.has(mediaId)) return decodeCache.get(mediaId);
  const blob = pool.blobs.get(mediaId);
  if (!blob) return null;
  try {
    const ctx = await getDecodeContext();
    const buf = await blob.arrayBuffer();
    const audio = await ctx.decodeAudioData(buf);
    decodeCache.set(mediaId, audio);
    return audio;
  } catch (e) {
    decodeCache.set(mediaId, null);
    return null;
  }
}

export function clearDecodeCache() { decodeCache.clear(); }

export async function renderAudioMix({ project, pool, range, sampleRate = 48000, channels = 2, onProgress }) {
  const dur = Math.max(0.05, range.end - range.start);
  const frames = Math.ceil(dur * sampleRate);
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new OAC(channels, frames, sampleRate);
  const soloMode = project.tracks.some((t) => t.solo);

  // 总线限幅：多轨叠加很容易削波，用一个温和的压缩器兜底
  const bus = ctx.createDynamicsCompressor();
  bus.threshold.value = -3;
  bus.knee.value = 8;
  bus.ratio.value = 12;
  bus.attack.value = 0.003;
  bus.release.value = 0.25;
  bus.connect(ctx.destination);

  const tasks = [];
  for (const track of project.tracks) {
    if (track.muted || (soloMode && !track.solo)) continue;
    for (const clip of project.clips) {
      if (clip.trackId !== track.id) continue;
      if (!clip.mediaId) continue;
      if (clip.start >= range.end || clip.start + clip.duration <= range.start) continue;
      const item = pool.get(clip.mediaId);
      if (!item || item.kind === 'image') continue;
      tasks.push(clip);
    }
  }

  let done = 0;
  for (const clip of tasks) {
    const buffer = await decodeMediaAudio(pool, clip.mediaId);
    done++;
    if (onProgress) onProgress(done / Math.max(1, tasks.length) * 0.5);
    if (!buffer) continue;
    const speed = clip.speed || 1;
    const clipStart = clip.start;
    const clipEnd = clip.start + clip.duration;
    const from = Math.max(clipStart, range.start);
    const to = Math.min(clipEnd, range.end);
    if (to <= from) continue;
    const when = from - range.start;
    const offset = sourceTime(clip, from);
    const sourceDur = Math.min((to - from) * speed, Math.max(0.01, buffer.duration - offset));
    if (sourceDur <= 0.01) continue;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = speed;
    const gain = ctx.createGain();
    src.connect(gain);
    gain.connect(bus);

    // 音量自动化（含关键帧与淡入淡出），20Hz 采样即可
    const step = 0.05;
    const n = Math.max(1, Math.ceil((to - from) / step));
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const tl = from - clipStart + i * step;
      curve[i] = clipGain(clip, Math.min(clip.duration, Math.max(0, tl)));
    }
    try {
      gain.gain.setValueAtTime(Math.max(0.0001, curve[0]), when);
      for (let i = 1; i < n; i++) gain.gain.linearRampToValueAtTime(Math.max(0.0001, curve[i]), when + i * step);
    } catch {
      gain.gain.value = 1;
    }

    try {
      src.start(when, offset, sourceDur);
    } catch (e) {
      console.warn('[audio]', e);
    }
  }

  const rendered = await ctx.startRendering();
  if (onProgress) onProgress(0.5);
  return rendered;
}

/* ------------------------------------------------------------- 主导出 ---- */

export async function exportVideo(opts) {
  const {
    project, pool, compositor, settings, onProgress, signal,
  } = opts;
  const range = settings.range || projectRange(project);
  const fps = settings.fps || project.fps;
  const width = Math.max(16, Math.round(settings.width / 2) * 2);
  const height = Math.max(16, Math.round(settings.height / 2) * 2);
  const bitrate = Math.round((settings.bitrateMbps || 12) * 1e6);
  const withAudio = settings.audio !== false && typeof window.AudioEncoder !== 'undefined';
  const report = (p, label) => onProgress && onProgress(Math.max(0, Math.min(1, p)), label);

  if (!window.VideoEncoder) throw new Error('当前环境不支持 WebCodecs，请改用 WebM 导出');

  const codec = pickAvcCodec(width, height, fps);
  let supported = false;
  try {
    const r = await window.VideoEncoder.isConfigSupported({ codec, width, height, bitrate, framerate: fps });
    supported = !!r.supported;
  } catch { supported = false; }
  if (!supported) {
    const alt = 'avc1.42001f';
    const r2 = await window.VideoEncoder.isConfigSupported({ codec: alt, width, height, bitrate, framerate: fps });
    if (!r2.supported) throw new Error('编码器不支持 H.264，请改用 WebM 导出');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });

  const q = width / project.width;
  compositor.q = q;

  const muxer = new Mp4Muxer({ width, height, fps, sampleRate: 48000, channels: 2 });
  let encodeError = null;

  const encoder = new window.VideoEncoder({
    output: (chunk, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description) {
        const d = meta.decoderConfig.description;
        muxer.setVideoConfig({ description: d instanceof Uint8Array ? d : new Uint8Array(d) });
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      muxer.addVideo(data, {
        timestamp: chunk.timestamp,
        duration: chunk.duration || Math.round(1e6 / fps),
        key: chunk.type === 'key',
      });
    },
    error: (e) => { encodeError = e; },
  });
  encoder.configure({ codec, width, height, bitrate, framerate: fps, latencyMode: 'quality', avc: { format: 'avc' } });

  const totalFrames = Math.max(1, Math.round((range.end - range.start) * fps));
  const keyEvery = Math.max(1, Math.round(fps * 2));
  const frameDurUs = Math.round(1e6 / fps);

  const visualTracks = project.tracks.filter((t) => t.kind === 'video' && !t.hidden);

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (signal && signal.aborted) throw Object.assign(new Error('已取消导出'), { canceled: true });
      if (encodeError) throw encodeError;
      const t = range.start + i / fps;

      // 1) 把所有相关片段 seek 到目标时间（并行：不同片段用不同解码元素）
      const needed = [];
      for (const track of visualTracks) {
        const list = project.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
        const idx = list.findIndex((c) => t >= c.start && t < c.start + c.duration);
        if (idx >= 0) {
          needed.push({ clip: list[idx], at: t });
          const tr = list[idx].transitionIn;
          if (tr && t < list[idx].start + tr.duration && list[idx - 1]) {
            const prev = list[idx - 1];
            needed.push({ clip: prev, at: Math.min(t, prev.start + prev.duration - 0.002) });
          }
        }
      }
      if (needed.length === 1) {
        await pool.seekClipFrame(needed[0].clip, needed[0].at);
      } else if (needed.length > 1) {
        await Promise.all(needed.map(({ clip, at }) => pool.seekClipFrame(clip, at).catch(() => null)));
      }

      // 2) 合成
      compositor.q = q;
      compositor.render(ctx, {
        project,
        time: t,
        showPlaceholder: false,
        frameFor: (mediaId, srcTime, clip) => pool.frameFor(mediaId, srcTime, clip),
      });

      // 3) 编码
      const frame = new window.VideoFrame(canvas, {
        timestamp: Math.round(i * frameDurUs),
        duration: frameDurUs,
      });
      encoder.encode(frame, { keyFrame: i % keyEvery === 0 });
      frame.close();

      while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
      if (i % 3 === 0) report((i / totalFrames) * (withAudio ? 0.72 : 0.96), `编码 ${i + 1}/${totalFrames} 帧`);
    }
    await encoder.flush();
  } finally {
    try { encoder.close(); } catch { }
  }

  // 音频
  let audioSkipped = false;
  if (withAudio) {
    try {
      const mix = await renderAudioMix({
        project, pool, range,
        sampleRate: 48000, channels: 2,
        onProgress: (p) => report(0.72 + p * 0.12, '混音'),
      });
      report(0.86, '编码音频');
      const aenc = new window.AudioEncoder({
        output: (chunk, meta) => {
          if (meta && meta.decoderConfig && meta.decoderConfig.description) {
            const d = meta.decoderConfig.description;
            muxer.setAudioConfig({ description: d instanceof Uint8Array ? d : new Uint8Array(d) });
          }
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          muxer.addAudio(data, { timestamp: chunk.timestamp, duration: chunk.duration || 0 });
        },
        error: (e) => { console.warn('[audio-enc]', e); audioSkipped = true; },
      });
      aenc.configure({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 });
      const BLOCK = 1024;
      const ch0 = mix.getChannelData(0);
      const ch1 = mix.numberOfChannels > 1 ? mix.getChannelData(1) : ch0;
      const total = mix.length;
      for (let off = 0; off < total; off += BLOCK) {
        if (signal && signal.aborted) throw Object.assign(new Error('已取消导出'), { canceled: true });
        const n = Math.min(BLOCK, total - off);
        const planar = new Float32Array(n * 2);
        planar.set(ch0.subarray(off, off + n), 0);
        planar.set(ch1.subarray(off, off + n), n);
        const ad = new window.AudioData({
          format: 'f32-planar',
          sampleRate: 48000,
          numberOfFrames: n,
          numberOfChannels: 2,
          timestamp: Math.round((off / 48000) * 1e6),
          data: planar,
        });
        aenc.encode(ad);
        ad.close();
        while (aenc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 2));
      }
      await aenc.flush();
      aenc.close();
    } catch (e) {
      console.warn('[export audio]', e);
      audioSkipped = true;
    }
  }

  report(0.94, '封装 MP4');
  const blob = muxer.finalize();
  report(1, '完成');
  return {
    blob,
    filename: settings.filename || 'DreikanterCut.mp4',
    mime: 'video/mp4',
    audioSkipped,
    durationSec: range.end - range.start,
    frames: totalFrames,
  };
}

/* ----------------------------------------------------- WebM 实时兜底 ---- */

export async function exportWebM(opts) {
  const { project, pool, compositor, settings, onProgress, signal } = opts;
  const range = settings.range || projectRange(project);
  const fps = settings.fps || project.fps;
  const width = settings.width || project.width;
  const height = settings.height || project.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const q = width / project.width;
  compositor.q = q;

  const stream = canvas.captureStream(fps);
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => window.MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const rec = new window.MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: (settings.bitrateMbps || 12) * 1e6 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((resolve) => { rec.onstop = () => resolve(new Blob(chunks, { type: mime })); });
  rec.start(200);

  const startWall = performance.now();
  const dur = range.end - range.start;
  const visualTracks = project.tracks.filter((t) => t.kind === 'video' && !t.hidden);

  await new Promise((resolve) => {
    const tick = () => {
      if (signal && signal.aborted) return resolve();
      const elapsed = (performance.now() - startWall) / 1000;
      if (elapsed >= dur) return resolve();
      const t = range.start + elapsed;
      for (const track of visualTracks) {
        const list = project.clips.filter((c) => c.trackId === track.id);
        const clip = list.find((c) => t >= c.start && t < c.start + c.duration);
        if (clip) {
          const el = pool.voices.get(clip.id)?.el;
          if (el) {
            const expect = sourceTime(clip, t);
            if (Math.abs(el.currentTime - expect) > 0.2) { try { el.currentTime = expect; } catch { } }
            if (el.paused) { try { el.play(); } catch { } }
            el.volume = clipGain(clip, t - clip.start);
          }
        }
      }
      compositor.q = q;
      compositor.render(ctx, {
        project, time: t,
        frameFor: (mediaId, st, clip) => pool.frameFor(mediaId, st, clip),
      });
      onProgress && onProgress(elapsed / dur, '实时录制');
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  rec.stop();
  pool.pauseAll();
  const blob = await done;
  onProgress && onProgress(1, '完成');
  return {
    blob,
    filename: (settings.filename || 'DreikanterCut').replace(/\.mp4$/i, '') + '.webm',
    mime,
    audioSkipped: true,
    durationSec: dur,
  };
}

/* ------------------------------------------------------------ 静帧 / 音频 ---- */

export async function exportFrame({ project, pool, compositor, time, width, settingsFilename = 'frame.png' }) {
  const w = width || project.width;
  const h = Math.round((w / project.width) * project.height);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const visualTracks = project.tracks.filter((t) => t.kind === 'video' && !t.hidden);
  for (const track of visualTracks) {
    const list = project.clips.filter((c) => c.trackId === track.id);
    const clip = list.find((c) => time >= c.start && time < c.start + c.duration);
    if (clip) await pool.seekClipFrame(clip, time);
  }
  compositor.q = w / project.width;
  compositor.render(ctx, {
    project, time,
    frameFor: (id, st, clip) => pool.frameFor(id, st, clip),
  });
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  return { blob, filename: settingsFilename };
}

export async function exportAudioWav({ project, pool, range, onProgress }) {
  const mix = await renderAudioMix({ project, pool, range, sampleRate: 48000, channels: 2, onProgress });
  const ch = [mix.getChannelData(0), mix.getChannelData(1)];
  const blob = encodeWav(ch, 48000);
  return { blob, filename: 'DreikanterCut.wav' };
}

/* ------------------------------------------------------------- 校验工具 ---- */

/** 用 <video> 回读导出的文件，验证容器与解码是否正常（自检用） */
export async function verifyMediaBlob(blob) {
  const url = URL.createObjectURL(blob);
  const v = document.createElement('video');
  v.src = url;
  v.muted = true;
  const info = { ok: false, duration: 0, width: 0, height: 0, error: null };
  try {
    await new Promise((resolve, reject) => {
      v.addEventListener('loadeddata', resolve, { once: true });
      v.addEventListener('error', () => reject(new Error('解码失败 code=' + (v.error && v.error.code))), { once: true });
      setTimeout(() => reject(new Error('加载超时')), 8000);
    });
    info.duration = v.duration;
    if (!isFinite(info.duration) || info.duration === 0) {
      // WebM(MediaRecorder) 常在元数据里没有时长，seek 到末尾可解析出真实值
      try {
        await new Promise((resolve) => {
          let done = false;
          const fin = () => { if (done) return; done = true; v.removeEventListener('timeupdate', fin); resolve(); };
          v.addEventListener('timeupdate', fin);
          v.currentTime = 1e101;
          setTimeout(fin, 900);
        });
        info.duration = isFinite(v.duration) ? v.duration : 0;
      } catch { info.duration = 0; }
    }
    info.width = v.videoWidth;
    info.height = v.videoHeight;
    // 抽一帧看是否有内容
    const c = document.createElement('canvas');
    c.width = 64; c.height = 36;
    const cx = c.getContext('2d');
    cx.drawImage(v, 0, 0, 64, 36);
    const d = cx.getImageData(0, 0, 64, 36).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    info.avgLuma = sum / (d.length / 4) / 3;
    info.ok = true;
  } catch (e) {
    info.error = e.message;
  } finally {
    v.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
  return info;
}
