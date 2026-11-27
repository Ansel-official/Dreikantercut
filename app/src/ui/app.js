/**
 * 应用外壳与服务层：
 * 菜单栏 / 工具区 / 状态栏 / 分栏拖拽 / 全局快捷键 / 文件与编辑动作。
 */
import { h, clamp, fmtTC, fmtDur, fmtBytes, pickFiles, nextFrame, isMac, sleep, uid } from '../core/util.js';
import { icon } from '../core/icons.js';
import {
  clipsOf, contentEnd, projectRange, clipById, trackById, createClip, DEFAULT_TEXT,
} from '../core/model.js';
import * as ops from '../core/ops.js';
import * as storage from '../core/storage.js';
import { parseSRT, buildSRT } from '../core/subs.js';
import { register, installBuiltins, matchCommand, run, displayKey, all as allCommands } from '../core/commands.js';
import { effects } from '../core/effects.js';
import { transitions } from '../core/transitions.js';
import { MediaPanel } from './mediaPanel.js';
import { Viewer } from './viewer.js';
import { Inspector } from './inspector.js';
import { Timeline } from './timeline.js';
import { openPalette } from './palette.js';
import { openExportDialog } from './exportDialog.js';
import { exportFrame } from '../core/export.js';
import { capabilities } from '../core/export.js';
import {
  toast, modal, confirmDialog, promptDialog, section, rowEl, contextMenu,
} from './widgets.js';

const VERSION = '1.1.0';

export function createApp(deps) {
  const { store, pool, plugins } = deps;
  const app = {
    store,
    pool,
    plugins,
    ui: {},
    actions: {},
    settings: { verifyAfterExport: false },
    selectedMedia: null,
    leftTab: 'media',
    lastCommand: null,
  };

  installBuiltins(app);
  app.runCommand = (id) => run(id, app);
  app.toast = toast;
  app.confirm = confirmDialog;

  /* ------------------------------------------------------------ 文件 ---- */

  app.file = {
    async newProject() {
      if (store.dirty) {
        const ok = await confirmDialog({ title: '新建项目', message: '当前工程有未保存的修改，继续将新建空项目。', okText: '继续' });
        if (!ok) return;
      }
      await storage.clearAutosave();
      store.newProject('未命名项目');
      pool.voices.forEach((v) => { try { v.el.pause(); v.el.removeAttribute('src'); } catch { } });
      pool.voices.clear();
      pool.images.clear();
      pool.blobs.clear();
      app.selectedMedia = null;
      app.syncTitle();
      toast('已新建项目');
    },

    async openProject() {
      const files = await pickFiles({ accept: '.dkcut,.json,application/json', multiple: false });
      if (!files.length) return;
      try {
        const text = await files[0].text();
        const proj = storage.projectFromJSON(text);
        store.loadProject(proj, { media: proj.media || [] });
        const { missing } = await storage.rehydrateMedia(pool);
        app.syncTitle();
        toast(`工程已打开${missing.length ? `，${missing.length} 个素材需重新链接` : ''}`, missing.length ? 'warn' : 'ok');
      } catch (e) {
        toast(`打开失败：${e.message}`, 'err');
      }
    },

    async openRecent() {
      const list = await storage.listProjects();
      const body = h('div', {});
      if (!list.length) body.append(h('div', { class: 'hint' }, '还没有本地保存的工程。用 Ctrl+S 保存后会出现在这里。'));
      for (const rec of list) {
        const row = h('div', {
          class: 'pal-item',
          style: { padding: '8px', borderBottom: '1px solid var(--line-1)', cursor: 'pointer' },
        },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', width: '100%' } },
            rec.thumb ? h('img', { src: rec.thumb, style: { width: '48px', height: '27px', objectFit: 'cover', border: '1px solid var(--line-2)' } }) : h('div', { style: { width: '48px', height: '27px', background: 'var(--bg-3)' } }),
            h('div', { style: { flex: '1', minWidth: '0' } },
              h('div', { style: { fontSize: '12px', color: 'var(--tx-1)' } }, rec.name),
              h('div', { class: 'tiny dim mono' }, `${fmtTC(rec.duration || 0, rec.fps || 30)} · ${rec.mediaCount} 个素材 · ${new Date(rec.updatedAt).toLocaleString()}`)),
            h('button', {
              class: 'btn small danger', onclick: async (e) => {
                e.stopPropagation();
                await storage.deleteProjectRecord(rec.id);
                ctl.close();
                app.file.openRecent();
              },
            }, '删除'),
          ));
        row.addEventListener('click', async () => {
          const full = await storage.loadProjectRecord(rec.id);
          if (!full) return toast('记录已失效', 'err');
          store.loadProject(full.project, { media: full.project.media || [] });
          const { missing } = await storage.rehydrateMedia(pool);
          app.syncTitle();
          ctl.close();
          toast(`已打开「${rec.name}」${missing.length ? `，${missing.length} 个素材缺失` : ''}`, missing.length ? 'warn' : 'ok');
        });
        body.append(row);
      }
      const ctl = modal({ title: '最近工程', width: 560, body });
    },

    async saveProject(asFile = false) {
      try {
        if (asFile) {
          const json = storage.projectToJSON(store.project);
          const blob = new Blob([json], { type: 'application/json' });
          const name = `${store.project.name || 'project'}.dkcut`;
          if (window.dkc?.saveFile) {
            const buf = await blob.arrayBuffer();
            const res = await window.dkc.saveFile(buf, name);
            if (res?.canceled) return;
            toast(`工程已导出：${res?.path || name}`, 'ok');
          } else {
            const a = h('a', { href: URL.createObjectURL(blob), download: name });
            document.body.append(a); a.click(); a.remove();
            toast('工程文件已下载（素材需重新链接）', 'ok');
          }
          return;
        }
        await storage.saveProject(store.project);
        store.dirty = false;
        store.emit('dirty', false);
        toast('工程已保存到本地', 'ok');
      } catch (e) {
        toast(`保存失败：${e.message}`, 'err');
      }
    },

    async importMedia() {
      const files = await pickFiles({ accept: 'video/*,audio/*,image/*', multiple: true });
      if (files.length) await app.file.importFiles(files);
    },

    async importFiles(files, { trackId = null, start = null } = {}) {
      if (!files?.length) return [];
      store.setStatus('正在导入素材…', 'info');
      const added = await pool.addFiles(files);
      for (const m of added) {
        // 落盘，保证刷新后还能恢复
        const blob = pool.blobs.get(m.id);
        if (blob) storage.putBlob(m.id, blob).catch(() => { });
      }
      if (start != null && added.length) {
        let t = start;
        store.begin('导入并插入');
        for (const media of added) {
          const clip = ops.addMediaClip(store, pool, media, { trackId: trackId || store.activeTrackId, start: t });
          if (clip) t = clip.start + clip.duration;
        }
        store.commit();
      }
      app.leftTab = 'media';
      app.showLeftTab('media');
      app.syncTitle();
      return added;
    },

    exportDialog() { openExportDialog(app); },

    /** 导入 SRT：按时间铺到「字幕」轨（没有就新建一条）。传入 srtText 可跳过文件选择。 */
    async importSrt(srtText = null) {
      let raw = srtText;
      if (raw == null) {
        const files = await pickFiles({ accept: '.srt,.vtt,text/plain', multiple: false });
        if (!files.length) return;
        raw = await files[0].text();
      }
      try {
        const cues = parseSRT(raw);
        if (!cues.length) { toast('没有解析到字幕条目', 'err'); return; }
        const p = store.project;
        store.begin(`导入字幕 ${cues.length} 条`);
        let track = p.tracks.find((t) => t.kind === 'video' && /字幕|subtitle|^T\d/i.test(`${t.name} ${t.label || ''}`));
        if (!track) {
          track = {
            id: uid('trk'), kind: 'video', name: 'T1', label: '字幕', height: 46,
            muted: false, hidden: false, locked: false, solo: false,
          };
          const firstVideo = p.tracks.findIndex((t) => t.kind === 'video');
          p.tracks.splice(firstVideo < 0 ? 0 : firstVideo, 0, track);
        }
        const style = {
          ...DEFAULT_TEXT(), size: 54, weight: 600, color: '#ffffff',
          bg: 'rgba(0,0,0,0.55)', bgPad: 0.32, y: 0.86, anim: 'fade', maxWidth: 0.8,
        };
        let added = 0;
        for (const cue of cues) {
          const clip = createClip('text', {
            trackId: track.id,
            start: cue.start,
            duration: Math.max(0.3, cue.end - cue.start),
            name: cue.text.split('\n')[0].slice(0, 30),
            text: { ...style, content: cue.text },
          });
          ops.placeClip(p, clip);
          added++;
        }
        store.commit();
        store.setPlayhead(cues[0].start);
        app.view.fit();
        toast(`已导入 ${added} 条字幕到「${track.name}」`, 'ok');
      } catch (e) {
        toast(`字幕导入失败：${e.message}`, 'err');
      }
    },

    /** 导出 SRT：把文字片段按时间写成字幕文件 */
    async exportSrt() {
      const text = buildSRT(store.project.clips);
      if (!text.trim()) { toast('时间线上没有文字片段', 'warn'); return; }
      const name = `${store.project.name || 'subtitles'}.srt`;
      try {
        if (window.dkc?.saveFile) {
          const buf = await new Blob([text], { type: 'text/plain;charset=utf-8' }).arrayBuffer();
          const r = await window.dkc.saveFile(buf, name);
          if (!r?.canceled) toast(`字幕已导出：${r?.path || name}`, 'ok');
        } else {
          const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })), download: name });
          document.body.append(a); a.click(); a.remove();
          toast('字幕已下载', 'ok');
        }
      } catch (e) {
        toast(`字幕导出失败：${e.message}`, 'err');
      }
    },

    async exportFrame() {
      const t = store.playhead;
      const res = await exportFrame({ project: store.project, pool, compositor: app.viewer.comp, time: t, width: store.project.width });
      if (window.dkc?.saveFile) {
        const buf = await res.blob.arrayBuffer();
        const r = await window.dkc.saveFile(buf, res.filename);
        if (!r?.canceled) toast(`当前帧已保存：${r?.path || res.filename}`, 'ok');
      } else {
        const a = h('a', { href: URL.createObjectURL(res.blob), download: res.filename });
        document.body.append(a); a.click(); a.remove();
        toast('当前帧已导出', 'ok');
      }
    },
  };

  /* ------------------------------------------------------------ 编辑 ---- */

  app.edit = {
    split() {
      const n = ops.splitAt(store, store.playhead);
      if (!n) toast('播放头处没有可分割的片段', 'warn');
    },
    deleteSelection(ripple = false) {
      if (!store.selection.size) return;
      const n = ops.deleteClips(store, null, { ripple });
      toast(`已删除 ${n} 个片段${ripple ? '（波纹）' : ''}`);
    },
    duplicate() { if (store.selection.size) ops.duplicateClips(store); },
    copy() { const n = ops.copyToClipboard(store, false); if (n) toast(`已复制 ${n} 个片段`); },
    cut() { const n = ops.copyToClipboard(store, true); if (n) toast(`已剪切 ${n} 个片段`); },
    paste() {
      const out = ops.pasteFromClipboard(store, { at: store.playhead });
      if (!out.length) toast('剪贴板为空', 'warn');
    },
    detachAudio() {
      const sel = store.selectedClips().filter((c) => c.kind === 'video' && c.mediaId);
      if (!sel.length) { toast('请选择带音频的视频片段', 'warn'); return; }
      const audioTrack = store.project.tracks.find((t) => t.kind === 'audio' && !t.locked) || store.project.tracks[0];
      store.begin('分离音频');
      for (const v of sel) {
        const a = ops.deepCopyClip(v);
        a.kind = 'audio';
        a.trackId = audioTrack.id;
        a.effects = [];
        a.transform = undefined;
        a.crop = undefined;
        a.name = `${v.name} · 音频`;
        store.project.clips.push(a);
        v.volume = 0;
      }
      store.commit();
      toast('已分离音频');
    },
  };

  /* ------------------------------------------------------------ 片段 ---- */

  app.clip = {
    addTransition() {
      const sel = store.selectedClips();
      if (!sel.length) { toast('请先选择片段', 'warn'); return; }
      for (const c of sel) ops.addTransition(store, c.id, 'crossfade', 0.6);
      toast('已添加交叉溶解');
    },
    removeTransition() {
      const sel = store.selectedClips().filter((c) => c.transitionIn);
      if (!sel.length) return toast('所选片段没有转场', 'warn');
      for (const c of sel) ops.removeTransition(store, c.id);
    },
    resetTransform() {
      const sel = store.selectedClips();
      if (!sel.length) return;
      ops.resetTransform(store, sel.map((c) => c.id));
    },
    async speedDialog() {
      const sel = store.selectedClips();
      if (!sel.length) { toast('请先选择片段', 'warn'); return; }
      const v = await promptDialog({
        title: '设置速度', label: '倍速（0.05 – 16，0.5 为半速）',
        value: String(sel[0].speed || 1),
      });
      if (v == null) return;
      const n = parseFloat(v);
      if (!isFinite(n) || n <= 0) { toast('请输入有效数字', 'err'); return; }
      ops.setClipSpeed(store, sel.map((c) => c.id), n);
      toast(`速度已设为 ${n}x`);
    },
    fitFill() {
      const sel = store.selectedClips().filter((c) => c.mediaId);
      if (!sel.length) return;
      store.begin('画面填充');
      for (const c of sel) {
        const m = pool.get(c.mediaId);
        if (!m || !m.width) continue;
        const p = store.project;
        const s1 = Math.min(p.width / m.width, p.height / m.height);
        const s2 = Math.max(p.width / m.width, p.height / m.height);
        c.transform.scale = s2 / s1;
        c.transform.x = 0;
        c.transform.y = 0;
        c.crop = { l: 0, t: 0, r: 0, b: 0 };
      }
      store.commit();
    },
    fitContain() {
      const sel = store.selectedClips();
      if (!sel.length) return;
      store.begin('恢复完整画面');
      for (const c of sel) {
        c.transform.scale = 1;
        c.transform.x = 0;
        c.transform.y = 0;
        c.crop = { l: 0, t: 0, r: 0, b: 0 };
        for (const k of Object.keys(c.kf || {})) if (k.startsWith('transform.')) delete c.kf[k];
      }
      store.commit();
    },
    fade(dir) {
      const sel = store.selectedClips().filter((c) => c.kind === 'audio' || c.kind === 'video');
      if (!sel.length) return;
      store.begin('音频淡化');
      for (const c of sel) {
        if (dir === 'in') c.fadeIn = Math.min(0.5, c.duration / 3);
        else c.fadeOut = Math.min(0.5, c.duration / 3);
      }
      store.commit();
      toast(dir === 'in' ? '已添加淡入' : '已添加淡出');
    },
  };

  /* ------------------------------------------------------------ 播放 ---- */

  const cutPoints = () => {
    const pts = new Set([0]);
    const p = store.project;
    for (const c of p.clips) { pts.add(c.start); pts.add(c.start + c.duration); }
    for (const m of p.markers) pts.add(m.t);
    pts.add(contentEnd(p));
    return Array.from(pts).sort((a, b) => a - b);
  };

  app.play = {
    step(n) { store.setPlayhead(store.playhead + n / store.project.fps); },
    goStart() { store.setPlayhead(projectRange(store.project).start); },
    goEnd() { store.setPlayhead(projectRange(store.project).end); },
    prevCut() {
      const t = store.playhead - 0.02;
      const pts = cutPoints().filter((x) => x < t - 0.01);
      store.setPlayhead(pts.length ? pts[pts.length - 1] : 0);
    },
    nextCut() {
      const t = store.playhead + 0.02;
      const pts = cutPoints().filter((x) => x > t + 0.01);
      store.setPlayhead(pts.length ? pts[0] : contentEnd(store.project));
    },
  };

  /* ------------------------------------------------------------ 视图 ---- */

  app.view = {
    zoomBy(f) { app.ui.timeline.zoomBy(f); },
    fit() { app.ui.timeline.fit(); },
    toggleLeft() {
      if (document.querySelector('.app').classList.contains('compact')) {
        app.showLeftTab(app.leftTab);
        document.body.classList.toggle('panel-left-hidden');
      } else {
        document.body.classList.toggle('panel-left-hidden');
      }
      app.ui.viewer.requestFit();
      app.ui.timeline.layout();
    },
    toggleRight() {
      document.body.classList.toggle('panel-right-hidden');
      app.ui.viewer.requestFit();
      app.ui.timeline.layout();
    },
    openPalette() { openPalette(app); },
    openHistory() {
      const rowsEl = h('div', { style: { maxHeight: '58vh', overflow: 'auto' } });
      const renderList = () => {
        const list = store.historyEntries();
        const cur = list.length;
        const items = [{ keep: 0, label: '初始状态' }].concat(list.map((e) => ({ keep: e.index, label: e.label })));
        items.reverse();
        rowsEl.replaceChildren();
        for (const it of items) {
          const row = h('div', {
            class: `pal-item ${it.keep === cur ? 'active' : ''}`,
            style: { padding: '6px 8px', cursor: 'pointer' },
          },
            h('span', { style: { flex: '1' } }, it.label),
            h('span', { class: 'k' }, it.keep === 0 ? '起点' : `#${it.keep}`),
            it.keep === cur ? h('span', { class: 'tiny', style: { color: 'var(--accent)', marginLeft: '6px' } }, '当前') : null);
          row.addEventListener('click', () => { store.gotoHistory(it.keep); renderList(); });
          rowsEl.append(row);
        }
        if (items.length === 1) rowsEl.append(h('div', { class: 'pal-empty' }, '还没有可回退的操作'));
      };
      renderList();
      modal({
        title: '历史记录',
        width: 520,
        body: rowsEl,
        footer: [
          h('span', { class: 'hint' }, '点击任意一步即可跳回（可再重做）'),
          h('div', { class: 'grow' }),
          h('button', { class: 'btn small', onclick: () => { store.undo(); renderList(); } }, '撤销'),
          h('button', { class: 'btn small', onclick: () => { store.redo(); renderList(); } }, '重做'),
        ],
      });
    },
    openShortcuts() {
      const groups = new Map();
      for (const c of allCommands()) {
        if (!c.key) continue;
        if (!groups.has(c.group)) groups.set(c.group, []);
        groups.get(c.group).push(c);
      }
      const body = h('div', { style: { columns: '2', columnGap: '18px' } });
      for (const [g, list] of groups) {
        const box = h('div', { style: { breakInside: 'avoid', marginBottom: '12px' } },
          h('div', { class: 'panel-title', style: { marginBottom: '4px' } }, g));
        for (const c of list) {
          box.append(h('div', { style: { display: 'flex', gap: '8px', fontSize: '11.5px', padding: '2px 0' } },
            h('span', { style: { flex: '1', color: 'var(--tx-2)' } }, c.title),
            h('span', { class: 'mono', style: { color: 'var(--tx-3)', fontSize: '10px' } }, displayKey(Array.isArray(c.key) ? c.key[0] : c.key))));
        }
        body.append(box);
      }
      modal({ title: '键盘快捷键', width: 680, body });
    },
    openAbout() {
      modal({
        title: '关于',
        width: 480,
        body: h('div', {},
          h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '10px' } },
            h('img', { src: 'assets/logo.svg', style: { width: '38px', height: '38px' } }),
            h('div', {},
              h('div', { style: { fontSize: '14px', letterSpacing: '0.08em', fontWeight: '600' } }, 'DREIKANTERCUT'),
              h('div', { class: 'tiny dim' }, `v${VERSION} · 轻量非线性剪辑器`))),
          h('div', { class: 'hint', style: { lineHeight: '1.9' } },
            '纯前端实现：Canvas 合成 + WebCodecs 编码 + 自写 MP4 封装，无任何第三方运行时依赖。',
            h('br'),
            '开源协议 MIT。你可以自由使用、修改、分发，包括商业用途。'),
          h('div', { style: { marginTop: '10px' } },
            h('dl', { class: 'kv' },
              h('dt', {}, '版本'), h('dd', {}, VERSION),
              h('dt', {}, '平台'), h('dd', {}, window.dkc?.platform || navigator.platform),
              h('dt', {}, '运行模式'), h('dd', {}, window.dkc ? '桌面端 (Electron)' : '浏览器'),
              h('dt', {}, '插件'), h('dd', {}, `${plugins.loaded.size} 已加载 / ${plugins.manifests.length} 可用`),
            )),
          h('div', { class: 'hint', style: { marginTop: '10px' } }, '© 2026 Apsis severs & Ansel Design · MIT License'),
        ),
      });
    },
    openProjectSettings() {
      const p = store.project;
      const name = h('input', { type: 'text', value: p.name });
      const body = h('div', {},
        h('div', { class: 'field' }, h('label', {}, '工程名称'), name),
        h('div', { class: 'hint' }, '修改分辨率会改变画布比例，已有片段按 contain 重新适配。'),
      );
      const ctl = modal({
        title: '项目设置', width: 480, body,
        footer: [h('div', { class: 'grow' }), h('button', { class: 'btn', onclick: () => ctl.close() }, '取消'),
          h('button', { class: 'btn primary', onclick: () => { store.begin('项目设置'); p.name = name.value || '未命名项目'; store.commit(); app.syncTitle(); ctl.close(); } }, '保存')],
      });
    },
    async openDiagnostics() {
      const caps = await capabilities();
      const usage = await estimateStorage();
      const body = h('div', {});
      body.append(h('dl', { class: 'kv', style: { gridTemplateColumns: '130px 1fr', rowGap: '6px' } },
        h('dt', {}, 'WebCodecs'), h('dd', {}, caps.webcodecs ? '可用' : '不可用'),
        h('dt', {}, 'H.264 编码'), h('dd', {}, caps.h264 ? '可用（MP4）' : '不可用'),
        h('dt', {}, 'AAC 编码'), h('dd', {}, caps.aac ? '可用' : '不可用（导出无音轨）'),
        h('dt', {}, 'MediaRecorder'), h('dd', {}, caps.webm ? '可用（WebM 兜底）' : '不可用'),
        h('dt', {}, '画布上限'), h('dd', {}, `${Math.min(16384, 4096 + 0)} · 预览 ${store.project.width}×${store.project.height}`),
        h('dt', {}, '本地存储'), h('dd', {}, usage ? `${usage.usage} / ${usage.quota}` : '不可用'),
        h('dt', {}, '素材缓存'), h('dd', {}, `${pool.blobs.size} 个 Blob，${pool.voices.size} 个解码元素`),
        h('dt', {}, '插件'), h('dd', {}, plugins.manifests.map((m) => m.name || m.id).join('、') || '无'),
        h('dt', {}, '用户代理'), h('dd', { style: { fontSize: '10px' } }, navigator.userAgent),
      ));
      if (plugins.errors.length) {
        body.append(h('div', { class: 'hint', style: { color: 'var(--danger)', marginTop: '8px' } }, '插件错误：' + plugins.errors.join('；')));
      }
      modal({ title: '诊断信息', width: 620, body });
    },
    async openPlugins() {
      const manifests = plugins.manifests;
      const body = h('div', {});
      if (!manifests.length) {
        body.append(h('div', { class: 'hint' }, '没有发现插件。插件放在 plugins/<名称>/ 目录下，并在 plugins/plugins.json 里登记。'));
      }
      for (const m of manifests) {
        const on = plugins.loaded.has(m.id);
        const row = h('div', {
          style: {
            display: 'flex', gap: '10px', alignItems: 'center', padding: '8px',
            borderBottom: '1px solid var(--line-1)',
          },
        },
          h('div', { style: { flex: '1', minWidth: '0' } },
            h('div', { style: { fontSize: '12px', color: 'var(--tx-1)' } }, `${m.name || m.id}  `, h('span', { class: 'tiny dim mono' }, `v${m.version || '0.0.0'}`)),
            h('div', { class: 'tiny dim', style: { marginTop: '2px' } }, m.description || '—'),
            h('div', { class: 'tiny', style: { color: 'var(--tx-4)', marginTop: '2px' } }, `作者：${m.author || '未知'} · 目录：plugins/${m.dir}`)),
          h('input', {
            type: 'checkbox', checked: on,
            onchange: async (e) => {
              await plugins.setEnabled(m.id, e.target.checked);
              toast(`${m.name || m.id} 已${e.target.checked ? '启用' : '禁用'}`);
              app.refreshEffectBrowsers();
            },
          }),
        );
        body.append(row);
      }
      body.append(h('div', { class: 'hint', style: { marginTop: '12px', lineHeight: '1.8' } },
        '开发插件：新建目录写入 plugin.json 与 index.js，导出 activate(api)，即可注册特效、转场、面板、命令或导出器。详细 API 见 docs/PLUGIN_API.md。'));
      modal({ title: '插件', width: 620, body });
    },
  };

  /* -------------------------------------------------------- 工具栏标签 ---- */

  app.showLeftTab = (tab) => {
    const isCompact = document.querySelector('.app').classList.contains('compact');
    const alreadyOpen = !document.body.classList.contains('panel-left-hidden') && app.leftTab === tab;
    app.leftTab = tab;
    for (const [id, panel] of Object.entries(app.ui.leftPanels)) {
      panel.el.hidden = id !== tab;
    }
    for (const [id, b] of Object.entries(app.ui.railBtns)) b.classList.toggle('active', id === tab);
    if (isCompact) {
      if (alreadyOpen) document.body.classList.add('panel-left-hidden');
      else {
        document.body.classList.remove('panel-left-hidden');
        document.body.classList.add('panel-right-hidden');
      }
    }
    app.ui.timeline?.layout();
  };

  app.syncTitle = () => {
    const name = store.project?.name || '未命名项目';
    document.title = `${name} — DreikanterCut ${VERSION}`;
    if (app.ui.projectName) app.ui.projectName.textContent = name;
    if (app.ui.dirtyDot) app.ui.dirtyDot.style.opacity = store.dirty ? '1' : '0';
  };

  /* ------------------------------------------------------------ 外壳 ---- */

  function mountMenubar() {
    const bar = document.getElementById('menubar');
    const menus = [
      { label: '文件', items: ['file.new', 'file.open', 'file.recent', '|', 'file.save', 'file.saveAs', '|', 'file.import', 'file.importSrt', '|', 'file.export', 'file.exportFrame', 'file.exportSrt'] },
      { label: '编辑', items: ['edit.undo', 'edit.redo', 'edit.history', '|', 'edit.cut', 'edit.copy', 'edit.paste', 'edit.duplicate', '|', 'edit.delete', 'edit.rippleDelete', '|', 'edit.split', 'edit.selectAll', 'edit.deselect'] },
      { label: '片段', items: ['clip.addTransition', 'clip.removeTransition', '|', 'clip.speed', 'clip.fitFill', 'clip.fitContain', 'edit.detachAudio', '|', 'clip.audioFadeIn', 'clip.audioFadeOut', 'clip.resetTransform'] },
      { label: '时间线', items: ['timeline.snap', 'timeline.rippleMode', '|', 'timeline.addMarker', 'timeline.removeMarker', 'timeline.setIn', 'timeline.setOut', 'timeline.clearInOut', '|', 'timeline.addTrackV', 'timeline.addTrackA', 'timeline.packTrack', '|', 'timeline.zoomIn', 'timeline.zoomOut', 'timeline.fit'] },
      { label: '视图', items: ['view.palette', '|', 'view.left', 'view.right', '|', 'view.project', 'view.shortcuts', '|', 'view.plugins', 'view.about'] },
    ];

    const word = h('div', { class: 'mb-word' }, [h('b', {}, 'DREIKANTER'), h('i', {}, 'CUT'), h('u', {}, 'V1.1')]);
    bar.append(word);
    const tinyMenu = h('button', { class: 'mb-item only-tiny', title: '命令面板' }, '≡');
    tinyMenu.addEventListener('click', () => openPalette(app));
    bar.append(tinyMenu);

    let openPop = null;
    let openBtn = null;
    const closePop = () => {
      if (openPop) { openPop.remove(); openPop = null; }
      if (openBtn) { openBtn.classList.remove('open'); openBtn = null; }
    };

    for (const m of menus) {
      const btn = h('button', { class: 'mb-item' }, m.label);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (openBtn === btn) { closePop(); return; }
        closePop();
        openBtn = btn;
        btn.classList.add('open');
        const pop = h('div', { class: 'menu-pop' });
        for (const id of m.items) {
          if (id === '|') { pop.append(h('div', { class: 'menu-sep' })); continue; }
          const c = allCommands().find((x) => x.id === id);
          if (!c) continue;
          const disabled = c.enabled && !c.enabled(app);
          const row = h('div', { class: `menu-row${disabled ? ' disabled' : ''}` },
            h('span', { class: 'mi', style: { display: 'inline-flex' } }),
            h('span', {}, c.title),
            c.key ? h('span', { class: 'mk' }, displayKey(Array.isArray(c.key) ? c.key[0] : c.key)) : null);
          row.addEventListener('click', () => { closePop(); app.runCommand(id); });
          pop.append(row);
        }
        document.body.append(pop);
        const r = btn.getBoundingClientRect();
        pop.style.left = `${Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)}px`;
        pop.style.top = `${r.bottom + 2}px`;
        openPop = pop;
      });
      bar.append(btn);
    }

    bar.append(h('div', { class: 'mb-spacer' }));

    app.ui.projectName = h('button', { class: 'mb-proj', title: '重命名工程' }, '未命名项目');
    app.ui.projectName.addEventListener('click', async () => {
      const v = await promptDialog({ title: '工程名称', label: '名称', value: store.project.name });
      if (v) { store.project.name = v; app.syncTitle(); store.emit('change', { reason: 'rename' }); }
    });
    app.ui.dirtyDot = h('span', { class: 'dot', style: { width: '5px', height: '5px', borderRadius: '50%', background: 'var(--accent)', opacity: '0' }, title: '有未保存的修改' });
    bar.append(app.ui.projectName, app.ui.dirtyDot);

    const exportBtn = h('button', { class: 'btn primary small', style: { marginLeft: '4px' }, title: '导出 Ctrl+E', onclick: () => openExportDialog(app) });
    exportBtn.append(icon('export', 12), '导出');
    bar.append(h('div', { style: { width: '6px' } }),
      h('button', { class: 'btn ghost icon small', title: `撤销 ${displayKey('mod+z')}`, onclick: () => store.undo() }, icon('undo', 13)),
      h('button', { class: 'btn ghost icon small', title: `重做 ${displayKey('mod+shift+z')}`, onclick: () => store.redo() }, icon('redo', 13)),
      h('button', { class: 'btn ghost small', title: '命令面板 Ctrl+K', onclick: () => openPalette(app) }, icon('search', 12)),
      exportBtn,
    );

    document.addEventListener('pointerdown', (e) => {
      if (openPop && !openPop.contains(e.target) && e.target !== openBtn) closePop();
    });
  }

  function mountRail() {
    const rail = document.getElementById('rail');
    app.ui.railBtns = {};
    const tabs = [
      { id: 'media', icon: 'media', title: '媒体池' },
      { id: 'effects', icon: 'effects', title: '特效' },
      { id: 'transitions', icon: 'transitions', title: '转场' },
      { id: 'text', icon: 'text', title: '文字' },
      { id: 'plugins', icon: 'plugins', title: '插件' },
    ];
    for (const t of tabs) {
      const b = h('button', { class: 'rail-tab', title: t.title }, icon(t.icon, 18));
      b.addEventListener('click', () => app.showLeftTab(t.id));
      app.ui.railBtns[t.id] = b;
      rail.append(b);
    }
    rail.append(h('div', { style: { flex: '1' } }));
    rail.append(h('div', { class: 'rail-sep' }));
    const settings = h('button', { class: 'rail-tab', title: '诊断与设置' }, icon('settings', 18));
    settings.addEventListener('click', () => app.view.openDiagnostics());
    const help = h('button', { class: 'rail-tab', title: '快捷键 (?)' }, icon('key', 18));
    help.addEventListener('click', () => app.view.openShortcuts());
    rail.append(settings, help);
  }

  /* ------------------------------------------------------ 左侧各标签页 ---- */

  function buildEffectBrowser() {
    const el = h('div', { class: 'panel' });
    el.append(h('div', { class: 'panel-head' }, h('div', { class: 'panel-title' }, '特效')));
    const wrap = h('div', { class: 'panel-body' });
    const box = h('div', { class: 'fx-grid' });
    wrap.append(box);
    el.append(wrap);
    const paint = () => {
      box.replaceChildren();
      for (const cat of effects.categories()) {
        box.append(h('div', { class: 'cat-label' }, cat));
        for (const def of effects.all().filter((d) => d.category === cat)) {
          const card = h('button', { class: 'fx-card', title: `${def.name}（点击应用到选中片段）` },
            h('span', { class: 'ico' }, icon(def.kind === 'pixel' ? 'grid' : def.category === '调色' ? 'sliders' : 'effects', 15)),
            h('span', {}, def.name));
          card.addEventListener('click', () => {
            if (!store.selection.size) { toast('先选择片段，再点击特效', 'warn'); return; }
            ops.addEffectTo(store, null, effects.make(def.id));
            toast(`已应用：${def.name}`);
          });
          box.append(card);
        }
      }
    };
    paint();
    el._paint = paint;
    return { el, paint };
  }

  function buildTransitionBrowser() {
    const el = h('div', { class: 'panel' });
    el.append(h('div', { class: 'panel-head' }, h('div', { class: 'panel-title' }, '转场')));
    const wrap = h('div', { class: 'panel-body' });
    const box = h('div', { class: 'fx-grid' });
    wrap.append(box, h('div', { class: 'insp-tip', style: { padding: '8px' } }, '选中片段后点击即可与前一相邻片段建立转场。转场区域位于片段开头。'));
    el.append(wrap);
    const paint = () => {
      box.replaceChildren();
      for (const cat of transitions.categories()) {
        box.append(h('div', { class: 'cat-label' }, cat));
        for (const def of transitions.all().filter((d) => d.category === cat)) {
          const card = h('button', { class: 'fx-card', title: def.name },
            h('span', { class: 'ico' }, icon('transitions', 15)), h('span', {}, def.name));
          card.addEventListener('click', () => {
            const sel = store.selectedClips();
            if (!sel.length) { toast('先选择片段', 'warn'); return; }
            for (const c of sel) ops.addTransition(store, c.id, def.id, 0.6);
            toast(`已添加转场：${def.name}`);
          });
          box.append(card);
        }
      }
    };
    paint();
    el._paint = paint;
    return { el, paint };
  }

  function buildTextBrowser() {
    const el = h('div', { class: 'panel' });
    el.append(h('div', { class: 'panel-head' }, h('div', { class: 'panel-title' }, '文字')));
    const body = h('div', { class: 'panel-body' });
    const presets = [
      { name: '大标题', text: '标题文字', size: 132, weight: 700, color: '#ffffff', anim: 'pop', y: 0.5 },
      { name: '副标题', text: '副标题说明', size: 72, weight: 500, color: '#e6e8ea', anim: 'up', y: 0.58 },
      { name: '封面字', text: 'COVER', size: 180, weight: 900, color: '#ffffff', anim: 'type', y: 0.42 },
      { name: '字幕条', text: '这里是一句字幕', size: 54, weight: 500, color: '#ffffff', anim: 'fade', y: 0.86, bg: '#00000088' },
      { name: '引言', text: '“一句话的力量”', size: 88, weight: 400, color: '#f0e6d2', anim: 'blur', y: 0.5 },
      { name: '数字', text: '2026', size: 220, weight: 900, color: '#e3a33c', anim: 'pop', y: 0.5 },
    ];
    const grid = h('div', { class: 'fx-grid' });
    for (const pr of presets) {
      const card = h('button', { class: 'fx-card', style: { flexDirection: 'column', alignItems: 'flex-start', gap: '2px' } },
        h('span', { style: { fontSize: '13px', fontWeight: '600', color: 'var(--tx-1)' } }, pr.name),
        h('span', { class: 'tiny dim' }, `${pr.size}px · ${pr.anim}`));
      card.addEventListener('click', () => {
        const clip = ops.addTextClip(store, { content: pr.text });
        if (!clip) return;
        store.begin('应用文字样式');
        Object.assign(clip.text, {
          size: pr.size, weight: pr.weight, color: pr.color, anim: pr.anim, y: pr.y,
        });
        if (pr.bg) { clip.text.bg = pr.bg; clip.text.bgPad = 0.35; }
        store.commit();
        app.showLeftTab('media');
      });
      grid.append(card);
    }
    body.append(grid);
    body.append(h('div', { style: { padding: '0 8px' } },
      h('button', {
        class: 'btn block', onclick: () => {
          const clip = ops.addTextClip(store, {});
          if (clip) toast('已添加文字片段，可在检查器编辑内容');
        },
      }, '＋ 添加空白文字')));
    body.append(h('div', { style: { padding: '4px 8px 0', display: 'grid', gap: '4px' } },
      h('button', { class: 'btn block', onclick: () => app.file.importSrt() }, '导入 SRT 字幕…'),
      h('button', { class: 'btn block', onclick: () => app.file.exportSrt() }, '导出 SRT 字幕…')));
    body.append(h('div', { class: 'insp-tip', style: { padding: '10px 8px' } },
      '文字片段与视频片段一样可以打关键帧、加特效、调不透明度。双击时间线上的文字可在检查器里编辑。'));
    el.append(body);
    return { el };
  }

  function buildPluginPanel() {
    const el = h('div', { class: 'panel' });
    el.append(h('div', { class: 'panel-head' },
      h('div', { class: 'panel-title' }, '插件'),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn ghost icon small', title: '插件管理', onclick: () => app.view.openPlugins() }, icon('settings', 12))));
    const body = h('div', { class: 'panel-body' });
    el.append(body);
    const paint = () => {
      body.replaceChildren();
      const list = plugins.manifests;
      if (!list.length) {
        body.append(h('div', { class: 'panel-empty' },
          h('b', {}, '还没有安装插件'),
          '插件是独立的 JS 目录，放在 plugins/ 下并在 plugins.json 登记即可被加载。',
          h('div', { style: { marginTop: '8px' } }, h('button', { class: 'btn small', onclick: () => app.view.openPlugins() }, '查看插件管理'))));
        return;
      }
      for (const m of list) {
        const on = plugins.loaded.has(m.id);
        body.append(h('div', { style: { padding: '8px', borderBottom: '1px solid var(--line-1)' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
            h('span', { style: { fontSize: '12px', color: on ? 'var(--tx-1)' : 'var(--tx-3)' } }, m.name || m.id),
            h('span', { class: 'tiny dim mono' }, `v${m.version || '0.0.0'}`),
            h('div', { style: { flex: '1' } }),
            h('input', {
              type: 'checkbox', checked: on,
              onchange: async (e) => {
                await plugins.setEnabled(m.id, e.target.checked);
                paint();
                app.refreshEffectBrowsers();
              },
            })),
          h('div', { class: 'tiny dim', style: { marginTop: '2px' } }, m.description || ''),
        ));
      }
      // 插件注册的面板
      const panels = plugins.allPanels();
      if (panels.length) {
        body.append(h('div', { class: 'cat-label', style: { padding: '8px' } }, '插件面板'));
        for (const p of panels) {
          const box = h('div', { style: { padding: '6px 8px' } });
          const host = h('div', {});
          box.append(h('div', { class: 'tiny dim', style: { marginBottom: '4px' } }, p.title || p.id), host);
          body.append(box);
          try { p.render(host, app); } catch (e) { host.textContent = '面板渲染失败：' + e.message; }
        }
      }
      if (plugins.errors.length) {
        body.append(h('div', { class: 'insp-tip', style: { color: 'var(--danger)' } }, plugins.errors.join('；')));
      }
    };
    paint();
    el._paint = paint;
    return { el, paint };
  }

  app.refreshEffectBrowsers = () => {
    for (const p of Object.values(app.ui.leftPanels)) p.paint?.();
  };

  /* ------------------------------------------------------------ 状态栏 ---- */

  function mountStatusbar() {
    const bar = document.getElementById('statusbar');
    app.ui.statusDot = h('span', { class: 'dot ok' });
    app.ui.statusMsg = h('span', { class: 'msg' }, '就绪');
    app.ui.stats = h('span', { class: 'mono' }, '');
    app.ui.store = h('span', { class: 'mono' }, '');
    bar.append(
      h('div', { class: 'sb-item' }, app.ui.statusDot, app.ui.statusMsg),
      h('div', { class: 'grow' }),
      h('div', { class: 'sb-item' }, app.ui.stats),
      h('div', { class: 'sb-item' }, app.ui.store),
      h('div', { class: 'sb-item mono sb-version' }, `DreikanterCut V${VERSION}`),
    );
    const update = () => {
      const p = store.project;
      const end = contentEnd(p);
      app.ui.stats.textContent = `${p.clips.length} 片段 · ${fmtTC(end, p.fps)} · ${p.tracks.length} 轨`;
      app.ui.store.textContent = `${pool.blobs.size} 素材`;
    };
    store.on('change', update);
    store.on('media', update);
    store.on('project', update);
    store.on('status', ({ msg, level }) => {
      app.ui.statusMsg.textContent = msg;
      app.ui.statusDot.className = `dot ${level === 'err' ? 'err' : level === 'warn' ? 'warn' : 'ok'}`;
    });
    update();
  }

  /* ------------------------------------------------------------ 分栏 ---- */

  function mountSplitters() {
    const root = document.documentElement;
    const dragV = (el, cssVar, min, max, invert = false) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        document.body.classList.add('resizing');
        const startX = e.clientX;
        const startW = parseFloat(getComputedStyle(root).getPropertyValue(cssVar));
        const move = (ev) => {
          let d = ev.clientX - startX;
          if (invert) d = -d;
          const w = clamp(startW + d, min, max);
          root.style.setProperty(cssVar, `${w}px`);
          app.ui.viewer.requestFit();
          app.ui.timeline.layout();
        };
        const up = () => {
          document.body.classList.remove('resizing');
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });
    };
    dragV(document.getElementById('splitL'), '--left-w', 200, 460);
    dragV(document.getElementById('splitR'), '--right-w', 240, 480, true);

    const hdiv = document.getElementById('splitT');
    hdiv.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      document.body.classList.add('resizing');
      const startY = e.clientY;
      const startH = parseFloat(getComputedStyle(root).getPropertyValue('--tl-h'));
      const move = (ev) => {
        const hgt = clamp(startH - (ev.clientY - startY), 140, window.innerHeight - 220);
        root.style.setProperty('--tl-h', `${hgt}px`);
        app.ui.viewer.requestFit();
        app.ui.timeline.layout();
      };
      const up = () => {
        document.body.classList.remove('resizing');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  /* ------------------------------------------------------ 全局快捷键 ---- */

  function mountKeyboard() {
    document.addEventListener('keydown', (e) => {
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) {
        if (e.key === 'Escape') t.blur();
        if (e.key === 'Enter' && t.tagName === 'INPUT' && !e.isComposing) { /* 保留默认 */ }
        return;
      }
      if (document.querySelector('.palette-back')) return;
      if (document.querySelector('.modal-back') && e.key !== 'Escape') return;
      const cmd = matchCommand(e);
      if (cmd) {
        e.preventDefault();
        app.runCommand(cmd.id);
      }
    });

    window.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault();
    }, { passive: false });
  }

  /* -------------------------------------------------------- 全局拖放 ---- */

  function mountDropZone() {
    const veil = document.getElementById('dropVeil');
    let depth = 0;
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      depth++;
      veil.hidden = false;
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) veil.hidden = true;
    });
    window.addEventListener('dragover', (e) => {
      if (hasFiles(e)) e.preventDefault();
    });
    window.addEventListener('drop', async (e) => {
      if (!hasFiles(e)) return;
      const handled = e.defaultPrevented;
      depth = 0;
      veil.hidden = true;
      if (handled) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer.files);
      if (!files.length) return;
      await app.file.importFiles(files);
      await nextFrame();
      app.view.fit();
    });
  }

  /* ------------------------------------------------------------ 启动 ---- */

  app.mount = () => {
    mountMenubar();
    mountRail();
    app.ui.mediaPanel = new MediaPanel(app);
    app.ui.mediaPanel.mount(document.getElementById('leftPanel'));

    const effBrowser = buildEffectBrowser();
    const trBrowser = buildTransitionBrowser();
    const textBrowser = buildTextBrowser();
    const plugBrowser = buildPluginPanel();
    app.ui.leftPanels = {
      media: { el: app.ui.mediaPanel.el },
      effects: { el: effBrowser.el, paint: effBrowser.paint },
      transitions: { el: trBrowser.el, paint: trBrowser.paint },
      text: { el: textBrowser.el },
      plugins: { el: plugBrowser.el, paint: plugBrowser.paint },
    };
    const leftHost = document.getElementById('leftPanel');
    for (const [id, p] of Object.entries(app.ui.leftPanels)) {
      if (id === 'media') continue;
      p.el.hidden = true;
      leftHost.append(p.el);
    }

    app.ui.viewer = new Viewer(app);
    app.ui.viewer.mount(document.getElementById('viewerHost'));
    app.ui.inspector = new Inspector(app);
    app.ui.inspector.mount(document.getElementById('inspector'));
    app.ui.timeline = new Timeline(app);
    app.ui.timeline.mount(document.getElementById('timelineHost'));

    mountStatusbar();
    mountSplitters();
    mountKeyboard();
    mountDropZone();

    app.showLeftTab('media');
    app.syncTitle();

    store.on('dirty', (d) => { if (app.ui.dirtyDot) app.ui.dirtyDot.style.opacity = d ? '1' : '0'; });
    store.on('toast', ({ msg, level }) => toast(msg, level));
    store.on('import-files', (files) => {
      app.file.importFiles(files).then(() => { app.view.fit(); });
    });

    // 窄屏：选中片段自动打开检查器
    store.on('selection', () => {
      const appEl = document.querySelector('.app');
      if (!appEl.classList.contains('compact')) return;
      if (store.selection.size) {
        document.body.classList.remove('panel-right-hidden');
        document.body.classList.add('panel-left-hidden');
        appEl.classList.remove('panel-left-open');
      }
    });

    // 自动保存
    const autosave = debounce_(async () => {
      if (!store.dirty) return;
      try { await storage.saveAutosave(store.project); } catch { }
    }, 1500);
    store.on('change', () => autosave());
    window.addEventListener('beforeunload', () => {
      try { storage.saveAutosave(store.project); } catch { }
    });

    // 窗口不可见时暂停：rAF 会被节流，继续播会音画不同步
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && store.playing) store.pause();
    });

    // 响应式（无头/模拟器下 window.innerWidth 不一定随视口变化，优先用根元素宽度）
    const viewportW = () => document.documentElement.clientWidth || window.innerWidth || 0;
    let wasCompact = null;
    const compact = () => {
      const w = viewportW();
      const isCompact = w < 1100;
      const appEl = document.querySelector('.app');
      appEl.classList.toggle('compact', isCompact);
      appEl.classList.toggle('tiny-screen', w < 700);
      if (isCompact !== wasCompact) {
        // 进入/退出窄屏时重置抽屉状态：桌面端两栏都展开，窄屏两栏都收起
        document.body.classList.toggle('panel-left-hidden', isCompact);
        document.body.classList.toggle('panel-right-hidden', isCompact);
        wasCompact = isCompact;
      }
      app.ui.viewer.requestFit();
      app.ui.timeline.layout();
    };
    window.addEventListener('resize', compact);
    window.addEventListener('orientationchange', compact);
    try {
      const ro = new ResizeObserver(() => compact());
      ro.observe(document.documentElement);
    } catch { }
    compact();
    setTimeout(compact, 120);

    // 插件面板变化时刷新
    plugins.on('change', () => { plugBrowser.paint?.(); app.refreshEffectBrowsers(); });
    plugins.on('panel', () => plugBrowser.paint?.());
    effects.onChange(() => app.refreshEffectBrowsers());
    transitions.onChange(() => app.refreshEffectBrowsers());
  };

  return app;
}

function debounce_(fn, ms) {
  let t = 0;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

async function estimateStorage() {
  try {
    if (!navigator.storage?.estimate) return null;
    const e = await navigator.storage.estimate();
    return { usage: fmtBytes(e.usage || 0), quota: fmtBytes(e.quota || 0) };
  } catch { return null; }
}

void trackById; void clipById; void fmtDur; void isMac; void sleep; void section; void rowEl; void contextMenu; void register;
