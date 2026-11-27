/**
 * 仅测试模式加载：合成素材、快捷操作。
 * 通过 ?test=1 打开，暴露 window.__DKC_TEST。
 */
import { Mp4Muxer, encodeWav } from './core/mp4.js';
import * as ops from './core/ops.js';

export function installTestHooks(dkc) {
  const { store, pool, app, storage } = dkc;

  async function makeVideo({ duration = 3, w = 640, h = 360, fps = 30, hue = 200, label = 'test' } = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    const muxer = new Mp4Muxer({ width: w, height: h, fps });
    let descSet = false;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig?.description) {
          muxer.setVideoConfig({ description: new Uint8Array(meta.decoderConfig.description) });
          descSet = true;
        }
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        muxer.addVideo(buf, { timestamp: chunk.timestamp, duration: chunk.duration || Math.round(1e6 / fps), key: chunk.type === 'key' });
      },
      error: (e) => { throw e; },
    });
    enc.configure({ codec: 'avc1.42001f', width: w, height: h, bitrate: 2_000_000, framerate: fps, avc: { format: 'avc' } });
    const total = Math.round(duration * fps);
    for (let i = 0; i < total; i++) {
      ctx.fillStyle = `hsl(${(hue + i * 1.6) % 360} 45% 28%)`;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = `hsl(${(hue + 40) % 360} 70% 62%)`;
      const x = (i / total) * (w - 80);
      ctx.fillRect(x, h * 0.35, 80, 80);
      ctx.fillStyle = '#fff';
      ctx.font = '600 28px "Segoe UI", sans-serif';
      ctx.fillText(`${label} ${i}`, 24, h - 28);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      enc.encode(frame, { keyFrame: i % 30 === 0 });
      frame.close();
    }
    await enc.flush();
    enc.close();
    if (!descSet) throw new Error('编码器未返回 avcC');
    const blob = muxer.finalize();
    return new File([blob], `${label}.mp4`, { type: 'video/mp4' });
  }

  function makeAudio({ duration = 3, sampleRate = 48000, freq = 440 } = {}) {
    const n = Math.round(duration * sampleRate);
    const a = new Float32Array(n);
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t * 4, (duration - t) * 4);
      a[i] = Math.sin(2 * Math.PI * freq * t) * 0.32 * env;
      b[i] = Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.22 * env;
    }
    const blob = encodeWav([a, b], sampleRate);
    return new File([blob], `tone-${freq}.wav`, { type: 'audio/wav' });
  }

  async function makeImage({ w = 640, h = 360, text = 'IMG' } = {}) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#1b2b3a');
    g.addColorStop(1, '#5a3a1e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e8eaed';
    ctx.font = `700 ${Math.round(h * 0.2)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(text, w / 2, h / 2);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    return new File([blob], `${text}.png`, { type: 'image/png' });
  }

  const api = {
    makeVideo, makeAudio, makeImage,

    /** 建立一个小型演示时间线 */
    async buildDemo({ withAudio = true } = {}) {
      const v = await makeVideo({ duration: 3, label: 'A', hue: 200 });
      const v2 = await makeVideo({ duration: 2.5, label: 'B', hue: 30 });
      const img = await makeImage({ text: 'TITLE' });
      const wav = withAudio ? makeAudio({ duration: 4 }) : null;
      const files = [v, v2, img].concat(wav ? [wav] : []);
      const added = await app.file.importFiles(files);
      // 清掉自动插入的片段，按测试要求重新排布
      store.project.clips = [];
      store.commit();
      const tracks = store.project.tracks;
      const videoTracks = tracks.filter((t) => t.kind === 'video');
      const vTop = videoTracks[0];                         // 上层（叠加文字）
      const vBottom = videoTracks[1] || videoTracks[0];    // 下层（主画面）
      const a1 = tracks.find((t) => t.kind === 'audio');
      const [mV, mB, mImg] = added;
      ops.addMediaClip(store, pool, mV, { trackId: vBottom.id, start: 0 });
      ops.addMediaClip(store, pool, mB, { trackId: vBottom.id, start: 3 });
      if (mImg) ops.addMediaClip(store, pool, mImg, { trackId: vTop.id, start: 4.6 });
      if (withAudio && added[3]) {
        ops.addMediaClip(store, pool, added[3], { trackId: a1.id, start: 0 });
      }
      ops.addTextClip(store, { content: 'DreikanterCut', start: 0.4, trackId: vTop.id });
      store.setPlayhead(1.2);
      app.view.fit();
      return { added, clips: store.project.clips.length };
    },

    async renderAt(t) {
      store.setPlayhead(t);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const canvas = app.ui.viewer.canvas;
      const c = document.createElement('canvas');
      c.width = canvas.width; c.height = canvas.height;
      c.getContext('2d').drawImage(canvas, 0, 0);
      return c.toDataURL('image/png');
    },

    async screenshotCanvas(quality = 0.8) {
      const canvas = app.ui.viewer.canvas;
      return canvas.toDataURL('image/jpeg', quality);
    },

    info() {
      return {
        version: window.__DKC.version,
        clipCount: store.project.clips.length,
        mediaCount: store.project.media.length,
        tracks: store.project.tracks.length,
        duration: store.project.clips.reduce((a, c) => Math.max(a, c.start + c.duration), 0),
        recording: window.__DKC_ERR.slice(),
        effects: dkc.effects.all().length,
        transitions: dkc.transitions.all().length,
        plugins: Array.from(dkc.plugins.loaded.keys()),
      };
    },
  };

  window.__DKC_TEST = api;
  return api;
}
