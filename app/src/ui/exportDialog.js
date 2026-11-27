/**
 * 导出对话框：格式、分辨率、码率、范围、进度与取消。
 */
import { h, fmtDur, fmtTC, fmtBytes, clamp } from '../core/util.js';
import { icon } from '../core/icons.js';
import { projectRange, RES_PRESETS } from '../core/model.js';
import {
  capabilities, exportVideo, exportWebM, exportFrame, exportAudioWav, verifyMediaBlob,
} from '../core/export.js';
import { modal, toast, sliderRow, selectRow, toggleRow, rowEl, confirmDialog } from './widgets.js';

export async function openExportDialog(app) {
  const s = app.store;
  const p = s.project;
  const range = projectRange(p);
  if (range.duration <= 0.01) {
    toast('时间线为空，没有可导出的内容', 'warn');
    return;
  }
  const caps = await capabilities();

  const state = {
    format: caps.h264 ? 'mp4' : 'webm',
    width: p.width,
    height: p.height,
    fps: Math.round(p.fps),
    bitrate: estimateBitrate(p.width, p.height),
    audio: true,
    filename: `${p.name || 'DreikanterCut'}_${stamp()}`,
    useInOut: p.inPoint != null || p.outPoint != null,
    aborted: false,
  };

  const info = h('div', { class: 'hint' });
  const progressWrap = h('div', { style: { display: 'none', marginTop: '10px' } });
  const bar = h('i');
  const progressLabel = h('div', { class: 'hint mono', style: { marginTop: '4px' } }, '');
  progressWrap.append(h('div', { class: 'progress' }, bar), progressLabel);

  const body = h('div', {});
  const form = h('div', {});

  const fmtSelect = selectRow({
    label: '格式',
    value: state.format,
    options: [
      { value: 'mp4', label: `MP4 · H.264${caps.h264 ? '' : '（不可用）'}` },
      { value: 'webm', label: 'WebM · 实时录制' },
      { value: 'png', label: 'PNG 静帧' },
      { value: 'wav', label: 'WAV 音频' },
    ],
    onChange: (v) => { state.format = v; syncFormat(); },
  });
  form.append(fmtSelect.el);

  // 平台预设：一键套用分辨率 + 帧率 + 码率
  const PRESETS = [
    { id: 'bili', label: 'B站 1080p', w: 1920, h: 1080, fps: 30, br: 14 },
    { id: 'yt60', label: 'YouTube 60', w: 1920, h: 1080, fps: 60, br: 22 },
    { id: 'douyin', label: '抖音竖屏', w: 1080, h: 1920, fps: 30, br: 10 },
    { id: 'xhs', label: '小红书 3:4', w: 1080, h: 1440, fps: 30, br: 10 },
    { id: 'square', label: '方形 1:1', w: 1080, h: 1080, fps: 30, br: 10 },
  ];
  const applyPreset = (pr) => {
    state.width = pr.w;
    state.height = pr.h;
    state.fps = pr.fps;
    state.bitrate = pr.br;
    resSelect.set(`${pr.w}x${pr.h}`);
    bitRateRow.set(pr.br);
    fpsCtl.set(String(pr.fps));
    updateEstimate();
  };
  const presetBox = h('div', { class: 'row', style: { alignItems: 'flex-start' } },
    h('div', { class: 'lbl' }, '预设'),
    h('div', { class: 'val', style: { flexWrap: 'wrap', gap: '4px' } },
      PRESETS.map((pr) => h('button', {
        class: 'btn small',
        title: `${pr.w}×${pr.h} · ${pr.fps}fps · ${pr.br}Mbps`,
        onclick: () => applyPreset(pr),
      }, pr.label))));
  form.append(presetBox);

  const resSelect = selectRow({
    label: '分辨率',
    value: `${state.width}x${state.height}`,
    options: RES_PRESETS.map((r) => ({ value: `${r.w}x${r.h}`, label: `${r.label}  (${r.w}×${r.h})` })),
    onChange: (v) => {
      const [w, hh] = v.split('x').map(Number);
      state.width = w; state.height = hh;
      state.bitrate = estimateBitrate(w, hh);
      bitRateRow.set(state.bitrate);
      updateEstimate();
    },
  });
  form.append(resSelect.el);

  const bitRateRow = sliderRow({
    label: '码率', value: state.bitrate, min: 1, max: 80, step: 0.5, digits: 1, unit: 'Mbps',
    onInput: (v) => { state.bitrate = v; updateEstimate(); },
    onChange: (v) => { state.bitrate = v; updateEstimate(); },
  });
  form.append(bitRateRow.el);

  const fpsCtl = selectRow({
    label: '帧率', value: String(state.fps), options: [24, 25, 30, 50, 60].map((f) => ({ value: String(f), label: `${f} fps` })),
    onChange: (v) => { state.fps = Number(v); updateEstimate(); },
  });
  const audioCtl = toggleRow({
    label: '包含音频', value: state.audio, hint: caps.aac ? 'AAC 192kbps' : '当前环境不支持 AAC，将只导出画面',
    onChange: (v) => { state.audio = v; },
  });
  const inoutCtl = toggleRow({
    label: '仅导出入出点区间', value: state.useInOut,
    hint: `${fmtTC(range.start, p.fps)} → ${fmtTC(range.end, p.fps)}`,
    onChange: (v) => { state.useInOut = v; updateEstimate(); },
  });
  form.append(fpsCtl.el, audioCtl.el, inoutCtl.el);

  const nameField = h('div', { class: 'field' }, h('label', {}, '文件名'), h('input', { type: 'text', value: state.filename, oninput: (e) => { state.filename = e.target.value; } }));
  form.append(nameField);

  const capsLine = h('div', { class: 'hint mono', style: { fontSize: '10px', marginBottom: '8px' } },
    caps.h264 ? `WebCodecs 就绪 · H.264 ${caps.aac ? '+ AAC' : '（无 AAC）'} · 离线快速导出` : '当前环境无 WebCodecs，将使用 WebM 实时录制（导出期间请不要暂停）');

  const estLine = h('div', { class: 'hint' });
  const updateEstimate = () => {
    const r = state.useInOut ? range : { start: 0, end: Math.max(0.1, p.clips.reduce((a, c) => Math.max(a, c.start + c.duration), 0)) };
    const dur = Math.max(0.01, r.end - r.start);
    const mb = ((state.bitrate * 1e6) / 8 * dur + (state.audio ? 192000 / 8 * dur : 0)) / 1024 / 1024;
    estLine.textContent = `时长 ${fmtDur(dur)} · 预计体积 ≈ ${mb < 1 ? `${(mb * 1024).toFixed(0)} KB` : `${mb.toFixed(1)} MB`} · 帧数 ${Math.round(dur * state.fps)}`;
  };

  const syncFormat = () => {
    const isImage = state.format === 'png';
    const isAudioOnly = state.format === 'wav';
    for (const el of [resSelect.el, bitRateRow.el, fpsCtl.el, audioCtl.el]) el.style.display = isAudioOnly ? 'none' : '';
    presetBox.style.display = isAudioOnly || isImage ? 'none' : '';
    if (isImage) {
      resSelect.el.style.display = 'none';
      bitRateRow.el.style.display = 'none';
      fpsCtl.el.style.display = 'none';
      audioCtl.el.style.display = 'none';
    }
    updateEstimate();
  };

  form.append(capsLine, estLine);

  // PNG 需要选择画质/尺寸
  const pngW = sliderRow({
    label: '宽度', value: state.width, min: 320, max: 3840, step: 2, digits: 0, unit: 'px',
    onInput: (v) => { state.width = v; }, onChange: (v) => { state.width = v; },
  });

  body.append(
    h('div', { style: { display: 'flex', gap: '10px' } },
      h('div', { style: { flex: '1', minWidth: '0' } }, form),
      h('div', { style: { width: '170px', flex: '0 0 170px' } },
        h('div', { class: 'hint', style: { marginBottom: '6px' } }, '工程'),
        h('dl', { class: 'kv' },
          h('dt', {}, '尺寸'), h('dd', {}, `${p.width}×${p.height}`),
          h('dt', {}, '帧率'), h('dd', {}, `${Math.round(p.fps)}`),
          h('dt', {}, '片段'), h('dd', {}, String(p.clips.length)),
          h('dt', {}, '总时长'), h('dd', {}, fmtTC(range.end, p.fps)),
        ),
        h('div', { class: 'hint', style: { marginTop: '12px' } }, '提示：离线编码速度取决于素材数量与解码性能，导出期间可继续使用界面但不要关闭窗口。'),
      ),
    ),
    progressWrap,
    pngW.el,
  );

  const ctl = modal({
    title: '导出',
    width: 680,
    body,
    footer: [
      h('button', { class: 'btn ghost', title: '打开插件与编码诊断', onclick: () => app.view.openDiagnostics() }, '诊断'),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn', onclick: () => ctl.close() }, '取消'),
      h('button', { class: 'btn primary', id: 'dkc-export-go' }, '开始导出'),
    ],
  });

  pngW.el.style.display = 'none';
  syncFormat();

  const goBtn = ctl.el.querySelector('#dkc-export-go');
  const cancelBtn = ctl.el.querySelectorAll('.modal-foot .btn')[1];

  goBtn.addEventListener('click', async () => {
    // 导出前体检：缺素材会画出占位帧，先问一句
    const missing = p.media.filter((m) => m.missing && p.clips.some((c) => c.mediaId === m.id));
    if (missing.length) {
      const ok = await confirmDialog({
        title: '有素材丢失',
        message: `${missing.map((m) => m.name).slice(0, 6).join('、')}${missing.length > 6 ? ' 等' : ''} 未找到源文件，这些片段会显示为占位。仍要导出吗？`,
        okText: '继续导出',
        danger: true,
      });
      if (!ok) return;
    }
    goBtn.disabled = true;
    cancelBtn.textContent = '中止';
    cancelBtn.onclick = () => { state.aborted = true; progressLabel.textContent = '正在中止…'; };
    progressWrap.style.display = '';
    const onProgress = (pct, label) => {
      bar.style.width = `${clamp(pct, 0, 1) * 100}%`;
      progressLabel.textContent = `${Math.round(pct * 100)}%  ${label || ''}`;
    };
    const controller = { get aborted() { return state.aborted; } };
    const started = performance.now();
    try {
      let result = null;
      if (state.format === 'mp4') {
        if (!caps.h264) throw new Error('此环境不支持 H.264 编码，请选择 WebM');
        result = await exportVideo({
          project: p, pool: app.pool, compositor: app.viewer.comp,
          settings: {
            width: state.width, height: state.height, fps: state.fps,
            bitrateMbps: state.bitrate, audio: state.audio,
            range: state.useInOut ? range : { start: 0, end: range.end },
            filename: `${state.filename}.mp4`,
          },
          onProgress, signal: controller,
        });
      } else if (state.format === 'webm') {
        result = await exportWebM({
          project: p, pool: app.pool, compositor: app.viewer.comp,
          settings: {
            width: state.width, height: state.height, fps: state.fps,
            bitrateMbps: state.bitrate,
            range: state.useInOut ? range : { start: 0, end: range.end },
            filename: `${state.filename}.webm`,
          },
          onProgress, signal: controller,
        });
      } else if (state.format === 'png') {
        result = await exportFrame({
          project: p, pool: app.pool, compositor: app.viewer.comp,
          time: s.playhead, width: state.width,
          settingsFilename: `${state.filename}.png`,
        });
        onProgress(1, '完成');
      } else if (state.format === 'wav') {
        result = await exportAudioWav({ project: p, pool: app.pool, range, onProgress });
      }
      if (state.aborted) throw Object.assign(new Error('已中止'), { canceled: true });

      const elapsed = ((performance.now() - started) / 1000).toFixed(1);
      const saved = await saveBlob(result.blob, result.filename);
      progressLabel.textContent = `${saved} · 用时 ${elapsed}s · ${fmtBytes(result.blob.size)}`;
      toast(`导出完成：${result.filename}（${fmtBytes(result.blob.size)}，${elapsed}s）`, 'ok');
      if (result.audioSkipped) toast('音频轨未写入（编码器不支持 AAC）', 'warn');

      if (state.format === 'mp4' && app.settings.verifyAfterExport) {
        const v = await verifyMediaBlob(result.blob);
        if (v.ok) toast(`校验通过：${v.width}×${v.height} · ${v.duration.toFixed(2)}s`, 'ok');
        else toast(`校验失败：${v.error}`, 'err');
      }
      ctl.close();
    } catch (e) {
      if (e && e.canceled) {
        toast('已中止导出', 'warn');
      } else {
        console.error(e);
        toast(`导出失败：${e.message}`, 'err');
      }
      progressWrap.style.display = 'none';
      goBtn.disabled = false;
      cancelBtn.textContent = '取消';
      cancelBtn.onclick = () => ctl.close();
      bar.style.width = '0%';
    }
  });
}

function estimateBitrate(w, hh) {
  const px = w * hh;
  if (px <= 1280 * 720) return 6;
  if (px <= 1920 * 1080) return 14;
  if (px <= 2560 * 1440) return 26;
  return 45;
}

async function saveBlob(blob, filename) {
  // Electron 原生保存对话框
  if (window.dkc && typeof window.dkc.saveFile === 'function') {
    try {
      const buf = await blob.arrayBuffer();
      const res = await window.dkc.saveFile(buf, filename);
      if (res && res.canceled) return '已取消保存';
      return res?.path ? `已保存到 ${res.path}` : '已保存';
    } catch (e) {
      console.warn('[saveFile]', e);
    }
  }
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: '媒体文件', accept: { [blob.type || 'application/octet-stream']: ['.' + (filename.split('.').pop() || 'bin')] } }],
      });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return '已保存';
    } catch (e) {
      if (e && e.name === 'AbortError') return '已取消保存';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.append(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 5000);
  return '已下载到默认目录';
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

void rowEl; void icon;
