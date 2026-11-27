/**
 * 媒体池面板：导入、预览、拖到时间线、重链接、删除。
 */
import { h, fmtDur, fmtBytes, clamp } from '../core/util.js';
import { icon } from '../core/icons.js';
import * as ops from '../core/ops.js';
import { contextMenu, confirmDialog, promptDialog, toast } from './widgets.js';

export class MediaPanel {
  constructor(app) {
    this.app = app;
    this.store = app.store;
    this.filter = '';
  }

  mount(host) {
    this.el = h('div', { class: 'panel' });
    this.head = h('div', { class: 'panel-head' },
      h('div', { class: 'panel-title' }, '媒体'),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn ghost icon small', title: '导入素材 (Ctrl+I)', onclick: () => this.app.file.importMedia() }, icon('plus', 13)));
    this.toolbar = h('div', { class: 'panel-sub' });
    this.search = h('input', { type: 'search', placeholder: '搜索素材…', style: { flex: '1', minWidth: '0' } });
    this.search.addEventListener('input', () => { this.filter = this.search.value.trim().toLowerCase(); this.renderGrid(); });
    this.filterBtn = h('button', { class: 'btn ghost icon small', title: '按类型筛选' }, icon('filter', 12));
    this.toolbar.append(this.search, this.filterBtn);

    this.body = h('div', { class: 'panel-body' });
    this.grid = h('div', { class: 'media-grid' });
    this.emptyBox = h('div', { class: 'panel-empty' },
      h('b', {}, '还没有素材'),
      '把视频、图片、音频拖进窗口，或点右上角 +。',
      h('div', { style: { marginTop: '8px' } },
        h('button', { class: 'btn small', onclick: () => this.app.file.importMedia() }, '选择文件…')),
      h('div', { class: 'tiny dim', style: { marginTop: '10px', lineHeight: '1.7' } },
        '支持 MP4 / MOV / WebM / MKV、PNG / JPG / WebP、MP3 / WAV / M4A / FLAC。'),
    );
    this.body.append(this.grid, this.emptyBox);
    this.el.append(this.head, this.toolbar, this.body);
    host.append(this.el);

    this.body.addEventListener('dragover', (e) => {
      if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
        e.preventDefault();
        this.el.style.boxShadow = 'inset 0 0 0 1px var(--accent-line)';
      }
    });
    this.body.addEventListener('dragleave', () => { this.el.style.boxShadow = ''; });
    this.body.addEventListener('drop', (e) => {
      this.el.style.boxShadow = '';
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        this.store.emit('import-files', Array.from(e.dataTransfer.files));
      }
    });

    this.store.on('media', () => this.renderGrid());
    this.store.on('media-update', () => this.renderGrid());
    this.store.on('project', () => this.renderGrid());
    this.renderGrid();
  }

  renderGrid() {
    if (!this.grid) return;
    const list = this.store.project.media;
    this.emptyBox.hidden = list.length > 0;
    const shown = list.filter((m) => !this.filter || (m.name + ' ' + (m.file || '')).toLowerCase().includes(this.filter));
    this.grid.replaceChildren(...shown.map((m) => this.card(m)));
    if (list.length && !shown.length) {
      this.grid.append(h('div', { class: 'panel-empty', style: { gridColumn: '1/-1' } }, '没有匹配的素材'));
    }
  }

  card(media) {
    const isSel = this.app.selectedMedia === media.id;
    const card = h('div', {
      class: `media-card${isSel ? ' sel' : ''}`,
      draggable: 'true',
      title: `${media.name}\n${media.kind}\n${media.width || ''}${media.width ? '×' : ''}${media.height || ''}  ${fmtDur(media.duration)}  ${fmtBytes(media.size)}`,
    });
    const thumb = h('div', { class: 'media-thumb' });
    if (media.thumb) {
      thumb.append(h('img', { src: media.thumb, alt: '', draggable: 'false' }));
    } else {
      thumb.append(h('span', { class: 'ph' }, icon(media.kind === 'audio' ? 'music' : media.kind === 'image' ? 'image' : 'film', 20)));
    }
    if (media.duration) thumb.append(h('span', { class: 'media-dur' }, fmtDur(media.duration)));
    if (media.missing) {
      thumb.append(h('span', { class: 'media-dur', style: { left: '3px', right: 'auto', color: 'var(--danger)' } }, '丢失'));
    }
    const badge = h('span', { class: 'media-dur', style: { left: '3px', right: 'auto', top: '3px', bottom: 'auto', color: 'var(--tx-3)' } },
      media.kind === 'audio' ? 'A' : media.kind === 'image' ? 'I' : 'V');
    thumb.append(badge);

    card.append(
      thumb,
      h('div', { class: 'media-name' }, media.name),
      h('div', { class: 'media-meta' },
        media.kind === 'audio'
          ? (media.hasAudio ? '音频' : '无声')
          : media.width ? `${media.width}×${media.height}` : '—'),
    );

    card.addEventListener('click', () => {
      this.app.selectedMedia = media.id;
      this.renderGrid();
    });
    card.addEventListener('dblclick', () => {
      this.app.selectedMedia = media.id;
      this.insertToTimeline(media);
    });
    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.app.selectedMedia = media.id;
      contextMenu([
        { label: '在播放头插入片段', icon: 'plus', onClick: () => this.insertToTimeline(media) },
        { label: '插入到当前轨道末尾', icon: 'arrowDown', onClick: () => {
          const track = this.store.track(this.store.activeTrackId) || this.store.project.tracks[0];
          const end = this.store.project.clips.filter((c) => c.trackId === track.id).reduce((a, c) => Math.max(a, c.start + c.duration), 0);
          ops.addMediaClip(this.store, this.app.pool, media, { trackId: track.id, start: end });
        } },
        { sep: true },
        { label: '重新链接素材…', icon: 'refresh', onClick: () => this.relink(media) },
        { label: '重命名…', icon: 'text', onClick: async () => {
          const v = await promptDialog({ title: '重命名素材', label: '名称', value: media.name });
          if (v) { this.store.begin('重命名素材'); media.name = v; this.store.commit(); }
        } },
        { label: '属性', icon: 'info', onClick: () => this.showInfo(media) },
        { sep: true },
        { label: '从项目中移除', icon: 'trash', onClick: async () => {
          const ok = await confirmDialog({ title: '移除素材', message: '该素材及时间线上引用它的片段都会被删除，是否继续？', okText: '移除', danger: true });
          if (ok) this.app.pool.remove(media.id);
        } },
      ], e.clientX, e.clientY);
    });
    card.addEventListener('dragstart', (e) => {
      this.app.selectedMedia = media.id;
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('application/x-dkc-media', media.id);
      e.dataTransfer.setData('text/plain', media.name);
      card.classList.add('dragging');
      setTimeout(() => card.classList.remove('dragging'), 120);
    });
    return card;
  }

  insertToTimeline(media) {
    const s = this.store;
    const notLiked = s.project.tracks.filter((t) => (t.kind === 'audio') === (media.kind === 'audio') && !t.locked);
    const track = s.track(s.activeTrackId);
    const useTrack = track && (track.kind === 'audio') === (media.kind === 'audio') && !track.locked ? track : notLiked[0];
    if (!useTrack) { toast('没有可用轨道', 'err'); return; }
    // 播放头处若已有片段，放到该轨道末尾，避免覆盖
    let start = s.playhead;
    const occupied = s.project.clips.some((c) => c.trackId === useTrack.id && Math.abs(c.start - start) < 0.02);
    if (occupied) {
      start = s.project.clips.filter((c) => c.trackId === useTrack.id).reduce((a, c) => Math.max(a, c.start + c.duration), 0);
    }
    ops.addMediaClip(s, this.app.pool, media, { trackId: useTrack.id, start });
    s.setPlayhead(start);
  }

  async relink(media) {
    const input = h('input', { type: 'file', style: { display: 'none' }, accept: 'video/*,audio/*,image/*' });
    document.body.append(input);
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return;
      const ok = await this.app.pool.relink(media.id, f);
      toast(ok ? '素材已重新链接' : '重新链接失败', ok ? 'ok' : 'err');
    });
    input.click();
  }

  showInfo(media) {
    const { modal } = this.app.ui;
    modal({
      title: '素材属性',
      width: 480,
      body: h('dl', { class: 'kv', style: { gridTemplateColumns: '88px 1fr', rowGap: '6px' } },
        h('dt', {}, '名称'), h('dd', {}, media.name),
        h('dt', {}, '文件'), h('dd', {}, media.file || '—'),
        h('dt', {}, '类型'), h('dd', {}, media.type || media.kind),
        h('dt', {}, '大小'), h('dd', {}, fmtBytes(media.size)),
        h('dt', {}, '时长'), h('dd', {}, fmtDur(media.duration)),
        h('dt', {}, '分辨率'), h('dd', {}, media.width ? `${media.width}×${media.height}` : '—'),
        h('dt', {}, '含音频'), h('dd', {}, media.hasAudio ? '是' : '否'),
        h('dt', {}, '内部 ID'), h('dd', {}, media.id),
      ),
    });
  }
}

void clamp;
