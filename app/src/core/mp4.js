/**
 * 极简 MP4（ISO BMFF）封装器：H.264 + AAC，非分片、单 chunk 布局。
 * 由 WebCodecs 产出的 EncodedVideoChunk / EncodedAudioChunk 直接灌入。
 * 不依赖任何第三方库。
 */

const fourcc = (s) => {
  const a = new Uint8Array(4);
  for (let i = 0; i < 4; i++) a[i] = s.charCodeAt(i) & 0xff;
  return a;
};

const u8 = (n) => new Uint8Array([n & 0xff]);
const u16 = (n) => { const a = new Uint8Array(2); new DataView(a.buffer).setUint16(0, n & 0xffff); return a; };
const u24 = (n) => new Uint8Array([(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
const u32 = (n) => { const a = new Uint8Array(4); new DataView(a.buffer).setUint32(0, n >>> 0); return a; };
const u64 = (n) => { const a = new Uint8Array(8); new DataView(a.buffer).setBigUint64(0, BigInt(Math.max(0, Math.floor(n)))); return a; };
const zeros = (n) => new Uint8Array(n);
const strz = (s) => {
  const bytes = new TextEncoder().encode(s);
  return concat([bytes, u8(0)]);
};

function concat(parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function total(parts) { let n = 0; for (const p of parts) n += p.length; return n; }

function box(type, parts = []) {
  const size = 8 + total(parts);
  return concat([u32(size), fourcc(type), ...parts]);
}

function fullbox(type, version, flags, parts = []) {
  return box(type, [u8(version), u24(flags), ...parts]);
}

const MATRIX = concat([
  u32(0x00010000), u32(0), u32(0),
  u32(0), u32(0x00010000), u32(0),
  u32(0), u32(0), u32(0x40000000),
]);

const FREQ_TABLE = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

export function audioSpecificConfig(sampleRate, channels) {
  let idx = FREQ_TABLE.indexOf(sampleRate);
  if (idx < 0) idx = 4; // 44100
  const objType = 2; // AAC-LC
  const b0 = (objType << 3) | (idx >> 1);
  const b1 = ((idx & 1) << 7) | (channels << 3);
  return new Uint8Array([b0, b1]);
}

export class Mp4Muxer {
  constructor(opts = {}) {
    this.width = opts.width || 1920;
    this.height = opts.height || 1080;
    this.fps = opts.fps || 30;
    this.videoTimescale = 90000;
    this.movieTimescale = 1000;
    this.video = { samples: [], config: null };
    this.audio = {
      samples: [],
      config: null,
      sampleRate: opts.sampleRate || 48000,
      channels: opts.channels || 2,
      timescale: opts.sampleRate || 48000,
    };
  }

  setVideoConfig(config) {
    if (config) this.video.config = config;
  }

  setAudioConfig(config) {
    if (config) this.audio.config = config;
  }

  _vsample(data, timestampUs, durationUs, key) {
    const d = Math.max(1, Math.round((durationUs / 1e6) * this.videoTimescale));
    const ts = Math.max(0, Math.round((timestampUs / 1e6) * this.videoTimescale));
    this.video.samples.push({ data, ts, d, key: !!key });
  }

  addVideo(data, { timestamp, duration = 0, key = false }) {
    const dur = duration || (1e6 / this.fps);
    this._vsample(data, timestamp, dur, key);
  }

  addAudio(data, { timestamp, duration = 0 }) {
    const sr = this.audio.sampleRate;
    const d = Math.max(1, Math.round(((duration || 1024 / sr * 1e6) / 1e6) * sr));
    const ts = Math.max(0, Math.round((timestamp / 1e6) * sr));
    this.audio.samples.push({ data, ts, d });
  }

  get hasVideo() { return this.video.samples.length > 0; }
  get hasAudio() { return this.audio.samples.length > 0; }

  /* -------------------------------------------------------------- 组装 ---- */

  finalize() {
    const hasVideo = this.hasVideo;
    const hasAudio = this.hasAudio;
    if (!hasVideo && !hasAudio) throw new Error('没有可写入的采样');

    const ftyp = box('ftyp', [
      fourcc('isom'), u32(512),
      fourcc('isom'), fourcc('iso2'), fourcc('avc1'), fourcc('mp41'),
    ]);

    const videoBytes = hasVideo ? concat(this.video.samples.map((s) => s.data)) : new Uint8Array(0);
    const audioBytes = hasAudio ? concat(this.audio.samples.map((s) => s.data)) : new Uint8Array(0);
    const mdat = box('mdat', [videoBytes, audioBytes]);
    const dataStart = ftyp.length + 8; // 跳过 mdat 的 size+type

    const videoDurationSec = hasVideo
      ? this.video.samples.reduce((a, s) => a + s.d, 0) / this.videoTimescale
      : 0;
    const audioDurationSec = hasAudio
      ? this.audio.samples.reduce((a, s) => a + s.d, 0) / this.audio.timescale
      : 0;
    const durationSec = Math.max(videoDurationSec, audioDurationSec);
    const movieDuration = Math.max(1, Math.round(durationSec * this.movieTimescale));

    const traks = [];
    if (hasVideo) traks.push(this._videoTrak(dataStart, videoDurationSec));
    if (hasAudio) traks.push(this._audioTrak(dataStart + videoBytes.length, audioDurationSec));

    const mvhd = fullbox('mvhd', 0, 0, [
      u32(0), u32(0), u32(this.movieTimescale), u32(movieDuration),
      u32(0x00010000), u16(0x0100), u16(0), u32(0), u32(0),
      MATRIX,
      zeros(24),
      u32(hasVideo ? (hasAudio ? 3 : 2) : 1),
    ]);

    const moov = box('moov', [mvhd, ...traks]);
    return new Blob([ftyp, mdat, moov], { type: 'video/mp4' });
  }

  _videoTrak(chunkOffset, durationSec) {
    const s = this.video.samples;
    const ts = this.videoTimescale;
    const dur = Math.max(1, Math.round(s.reduce((a, x) => a + x.d, 0)));
    const cfg = this.video.config || {};
    const desc = cfg.description ? new Uint8Array(cfg.description) : null;
    if (!desc) throw new Error('缺少 avcC 描述信息（编码器未输出 decoderConfig）');

    const avc1 = box('avc1', [
      zeros(6), u16(1),
      u16(0), u16(0), u32(0), u32(0), u32(0),
      u16(this.width), u16(this.height),
      u32(0x00480000), u32(0x00480000),
      u32(0), u16(1),
      (() => { const n = new Uint8Array(32); const b = new TextEncoder().encode('DreikanterCut'); n.set(b.subarray(0, 31)); return n; })(),
      u16(0x0018), u16(0xffff),
      box('avcC', [desc]),
    ]);

    const stsd = fullbox('stsd', 0, 0, [u32(1), avc1]);

    // stts：游程编码
    const sttsEntries = [];
    for (const x of s) {
      const last = sttsEntries[sttsEntries.length - 1];
      if (last && last.d === x.d) last.c++;
      else sttsEntries.push({ c: 1, d: x.d });
    }
    const stts = fullbox('stts', 0, 0, [
      u32(sttsEntries.length),
      ...sttsEntries.flatMap((e) => [u32(e.c), u32(e.d)]),
    ]);

    // stss：关键帧（全部为关键帧时省略，播放器默认全同步）
    const syncIdx = [];
    s.forEach((x, i) => { if (x.key) syncIdx.push(i + 1); });
    const needStss = syncIdx.length > 0 && syncIdx.length < s.length;
    const stss = needStss ? fullbox('stss', 0, 0, [u32(syncIdx.length), ...syncIdx.map((i) => u32(i))]) : null;

    const stsc = fullbox('stsc', 0, 0, [u32(1), u32(1), u32(s.length), u32(1)]);
    const stsz = fullbox('stsz', 0, 0, [u32(0), u32(s.length), ...s.map((x) => u32(x.data.length))]);
    const stco = fullbox('stco', 0, 0, [u32(1), u32(chunkOffset)]);

    const stbl = box('stbl', [stsd, stts, ...(stss ? [stss] : []), stsc, stsz, stco]);
    const vmhd = fullbox('vmhd', 0, 1, [u16(0), u16(0), u16(0), u16(0)]);
    const dinf = box('dinf', [fullbox('dref', 0, 0, [u32(1), fullbox('url ', 0, 1)])]);
    const minf = box('minf', [vmhd, dinf, stbl]);
    const hdlr = fullbox('hdlr', 0, 0, [u32(0), fourcc('vide'), zeros(12), strz('VideoHandler')]);
    const mdhd = fullbox('mdhd', 0, 0, [u32(0), u32(0), u32(ts), u32(dur), u16(0x55c4), u16(0)]);
    const mdia = box('mdia', [mdhd, hdlr, minf]);

    const tkhd = fullbox('tkhd', 0, 7, [
      u32(0), u32(0), u32(1), u32(0),
      u32(Math.max(1, Math.round((dur / ts) * this.movieTimescale))),
      zeros(8), u16(0), u16(0), u16(0), u16(0),
      MATRIX,
      u32(this.width << 16), u32(this.height << 16),
    ]);

    return box('trak', [tkhd, mdia]);
  }

  _audioTrak(chunkOffset, durationSec) {
    const s = this.audio.samples;
    const sr = this.audio.sampleRate;
    const ch = this.audio.channels;
    const cfg = this.audio.config || {};
    const asc = cfg.description ? new Uint8Array(cfg.description) : audioSpecificConfig(sr, ch);
    const dur = Math.max(1, Math.round(s.reduce((a, x) => a + x.d, 0)));

    // esds
    const dsi = box('', []); // 占位，见下
    void dsi;
    const decSpecific = concat([u8(0x05), u8(asc.length), asc]);
    const avgBitrate = 192000;
    const decoderConfig = concat([
      u8(0x04), u8(13 + asc.length),
      u8(0x40), // AAC
      u8(0x15), // audio stream
      u24(0), u32(avgBitrate), u32(avgBitrate),
      decSpecific,
    ]);
    const slConfig = concat([u8(0x06), u8(1), u8(0x02)]);
    const esPayload = concat([u16(1), u8(0), decoderConfig, slConfig]);
    const esDesc = concat([u8(0x03), u8(esPayload.length), esPayload]);
    const esds = fullbox('esds', 0, 0, [esDesc]);

    const mp4a = box('mp4a', [
      zeros(6), u16(1),
      u32(0), u32(0),
      u16(ch), u16(16), u16(0), u16(0),
      u32(sr << 16),
      esds,
    ]);

    const stsd = fullbox('stsd', 0, 0, [u32(1), mp4a]);

    const sttsEntries = [];
    for (const x of s) {
      const last = sttsEntries[sttsEntries.length - 1];
      if (last && last.d === x.d) last.c++;
      else sttsEntries.push({ c: 1, d: x.d });
    }
    const stts = fullbox('stts', 0, 0, [
      u32(sttsEntries.length),
      ...sttsEntries.flatMap((e) => [u32(e.c), u32(e.d)]),
    ]);
    const stsc = fullbox('stsc', 0, 0, [u32(1), u32(1), u32(s.length), u32(1)]);
    const stsz = fullbox('stsz', 0, 0, [u32(0), u32(s.length), ...s.map((x) => u32(x.data.length))]);
    const stco = fullbox('stco', 0, 0, [u32(1), u32(chunkOffset)]);

    const stbl = box('stbl', [stsd, stts, stsc, stsz, stco]);
    const smhd = fullbox('smhd', 0, 0, [u16(0), u16(0)]);
    const dinf = box('dinf', [fullbox('dref', 0, 0, [u32(1), fullbox('url ', 0, 1)])]);
    const minf = box('minf', [smhd, dinf, stbl]);
    const hdlr = fullbox('hdlr', 0, 0, [u32(0), fourcc('soun'), zeros(12), strz('SoundHandler')]);
    const mdhd = fullbox('mdhd', 0, 0, [u32(0), u32(0), u32(sr), u32(dur), u16(0x55c4), u16(0)]);
    const mdia = box('mdia', [mdhd, hdlr, minf]);

    const tkhd = fullbox('tkhd', 0, 7, [
      u32(0), u32(0), u32(2), u32(0),
      u32(Math.max(1, Math.round((dur / sr) * this.movieTimescale))),
      zeros(8), u16(0), u16(1), u16(0x0100), u16(0),
      MATRIX,
      u32(0), u32(0),
    ]);

    return box('trak', [tkhd, mdia]);
  }
}

/* ------------------------------------------------------------- WAV 导出 ---- */

export function encodeWav(channels, sampleRate) {
  // channels: Float32Array[]
  const numCh = channels.length;
  const n = channels[0].length;
  const bytesPerSample = 2;
  const dataSize = n * numCh * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const wstr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  wstr(8, 'WAVE');
  wstr(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * numCh * bytesPerSample, true);
  v.setUint16(32, numCh * bytesPerSample, true);
  v.setUint16(34, 16, true);
  wstr(36, 'data');
  v.setUint32(40, dataSize, true);
  let off = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < numCh; c++) {
      let s = Math.max(-1, Math.min(1, channels[c][i] || 0));
      v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}
