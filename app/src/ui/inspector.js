/**
 * 检查器：片段属性、变换、关键帧、特效栈、文字、音频、转场、项目设置。
 * 交互期间（拖动滑杆/输入）延迟重建，避免控件丢失输入焦点。
 */
import { h, clamp, fmtNum, fmtDur, fmtTC, debounce } from '../core/util.js';
import { icon } from '../core/icons.js';
import {
  clipProp, setClipProp, hasKF, toggleKFAt, clipById, trackById, contentEnd,
  projectRange, sourceDuration, CLIP_KINDS, RES_PRESETS, FPS_PRESETS, DEFAULT_TRANSFORM,
} from '../core/model.js';
import { effects } from '../core/effects.js';
import { transitions } from '../core/transitions.js';
import * as ops from '../core/ops.js';
import {
  section, sliderRow, numberRow, selectRow, toggleRow, colorRow, rowEl, modal, toast,
} from './widgets.js';

const FONTS = [
  { value: 'system-ui, "Microsoft YaHei UI", "PingFang SC", sans-serif', label: '系统黑体' },
  { value: '"Microsoft YaHei", "PingFang SC", sans-serif', label: '微软雅黑' },
  { value: 'SimSun, "Songti SC", serif', label: '宋体' },
  { value: 'KaiTi, "Kaiti SC", serif', label: '楷体' },
  { value: '"Cascadia Mono", Consolas, monospace', label: '等宽' },
  { value: 'Impact, "Arial Black", sans-serif', label: '粗黑 Impact' },
  { value: 'Georgia, serif', label: 'Georgia' },
];

const BLENDS = [
  { value: 'normal', label: '正常' },
  { value: 'multiply', label: '正片叠底' },
  { value: 'screen', label: '滤色' },
  { value: 'overlay', label: '叠加' },
  { value: 'darken', label: '变暗' },
  { value: 'lighten', label: '变亮' },
  { value: 'difference', label: '差值' },
  { value: 'add', label: '相加' },
];

export class Inspector {
  constructor(app) {
    this.app = app;
    this.store = app.store;
    this.busy = false;
    this.pending = false;
  }

  mount(host) {
    this.el = h('div', { class: 'panel' });
    this.head = h('div', { class: 'panel-head' },
      h('div', { class: 'panel-title' }, '检查器'),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn ghost icon small', title: '重置变换', onclick: () => this.app.clip.resetTransform() }, icon('reset', 12)),
      h('button', { class: 'btn ghost icon small', title: '隐藏检查器 (Ctrl+2)', onclick: () => this.app.view.toggleRight() }, icon('close', 11)));
    this.body = h('div', { class: 'panel-body' });
    this.el.append(this.head, this.body);
    host.append(this.el);

    // 任意位置的按下都暂停重建：拖动时间线/滑杆时避免 60fps 重排检查器
    const markBusy = () => { this.busy = true; };
    const clearBusy = () => {
      setTimeout(() => {
        this.busy = false;
        if (this.pending) { this.pending = false; this.render(); }
      }, 90);
    };
    document.addEventListener('pointerdown', markBusy, true);
    this.el.addEventListener('focusin', markBusy);
    window.addEventListener('pointerup', clearBusy);
    this.el.addEventListener('focusout', () => setTimeout(clearBusy, 120));

    this.store.on('selection', () => this.render());
    this.store.on('project', () => this.render());
    this.store.on('change', () => this.render());
    this.store.on('playhead', () => this.refreshKFIndicators());
    this.render();
  }

  focusClip() {
    this.body.scrollTop = 0;
    this.body.animate?.([{ background: 'var(--accent-dim)' }, { background: 'transparent' }], { duration: 260 });
  }

  render() {
    if (!this.el) return;
    if (this.busy) { this.pending = true; return; }
    const sel = this.store.selectedClips();
    this.body.replaceChildren();
    const scroll = this.body.scrollTop;
    if (!sel.length) {
      this.renderProject();
    } else if (sel.length === 1) {
      this.renderClip(sel[0]);
    } else {
      this.renderMulti(sel);
    }
    this.body.scrollTop = scroll;
  }

  refreshKFIndicators() {
    // 轻量刷新：仅更新关键帧按钮状态
    for (const b of this.body.querySelectorAll('.kf[data-path]')) {
      const clip = this.store.selectedClips()[0];
      if (!clip) continue;
      const on = hasKF(clip, b.dataset.path);
      b.classList.toggle('on', on);
      b.replaceChildren(icon(on ? 'diamondFill' : 'diamond', 11));
    }
  }

  /* ------------------------------------------------------------ 项目 ---- */

  renderProject() {
    const s = this.store;
    const p = s.project;
    const range = projectRange(p);
    const body = h('div', {});
    body.append(
      h('div', { class: 'insp-empty', style: { paddingBottom: '4px' } },
        h('b', { style: { color: 'var(--tx-2)', display: 'block', marginBottom: '4px' } }, p.name),
        `${p.width}×${p.height} · ${Math.round(p.fps)} fps · ${p.clips.length} 个片段`),
    );

    const seq = h('div', {});
    seq.append(
      sliderRow({
        label: '帧率', value: p.fps, min: 1, max: 120, step: 1, digits: 0, unit: 'fps',
        onInput: () => { }, onChange: (v) => { p.fps = Math.round(v); this.store.touchProject(); this.render(); },
      }).el,
      selectRow({
        label: '分辨率', value: `${p.width}x${p.height}`,
        options: RES_PRESETS.map((r) => ({ value: `${r.w}x${r.h}`, label: r.label })).concat([{ value: 'custom', label: '自定义…' }]),
        onChange: (v) => {
          if (v === 'custom') return;
          const [w, hh] = v.split('x').map(Number);
          p.width = w; p.height = hh;
          this.store.touchProject();
          this.app.viewer.requestFit();
          this.render();
        },
      }).el,
      numberRow({
        label: '宽度', value: p.width, min: 64, max: 7680, step: 2, digits: 0,
        onChange: (v) => { p.width = Math.round(v); p.height = Math.round((v * p.height) / p.width); this.store.touchProject(); this.app.viewer.requestFit(); this.render(); },
      }).el,
    );
    body.append(section('序列', seq).el);

    const io = h('div', {});
    io.append(
      rowEl('入点', h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } },
        h('span', { class: 'mono tiny', style: { color: 'var(--tx-2)' } }, p.inPoint == null ? '—' : fmtTC(p.inPoint, p.fps)),
        h('button', { class: 'btn small ghost', onclick: () => ops.setInOut(this.store, 'in') }, '设为入点'))),
      rowEl('出点', h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } },
        h('span', { class: 'mono tiny', style: { color: 'var(--tx-2)' } }, p.outPoint == null ? '—' : fmtTC(p.outPoint, p.fps)),
        h('button', { class: 'btn small ghost', onclick: () => ops.setInOut(this.store, 'out') }, '设为出点'))),
      h('div', { class: 'insp-tip' }, `导出范围：${fmtTC(range.start, p.fps)} → ${fmtTC(range.end, p.fps)}（${fmtDur(range.duration)}）`),
    );
    body.append(section('导出范围', io).el);

    const tips = h('div', { class: 'insp-tip' },
      h('div', {}, '· 拖入素材到时间线开始 ◆ 空白处点按定位播放头'),
      h('div', {}, '· Ctrl+K 命令面板 ◆ 按 ? 查看全部快捷键'),
      h('div', {}, '· 选中片段后可在此调整变换、特效与声音'),
    );
    body.append(section('上手提示', tips, { collapsed: false }).el);

    const plugins = h('div', { class: 'insp-tip' },
      `${this.app.plugins?.loaded.size || 0} 个插件已加载 · ${effects.all().length} 个特效 · ${transitions.all().length} 个转场`);
    body.append(section('已安装', plugins, { collapsed: true }).el);

    this.body.append(body);
  }

  /* ------------------------------------------------------------ 多选 ---- */

  renderMulti(sel) {
    const body = h('div', {});
    body.append(h('div', { class: 'insp-empty' }, `已选中 ${sel.length} 个片段`, h('div', { class: 'dim tiny' }, '批量操作：删除、对齐、复制、设置速度')));
    const actions = h('div', { style: { padding: '4px 8px 8px', display: 'grid', gap: '4px' } });
    const mk = (label, fn) => h('button', { class: 'btn', style: { justifyContent: 'flex-start' }, onclick: fn }, label);
    actions.append(
      mk('首尾相接排列', () => ops.alignClips(this.store, null, 'sequence')),
      mk('起点对齐最左', () => ops.alignClips(this.store, null, 'start')),
      mk('终点对齐最右', () => ops.alignClips(this.store, null, 'end')),
      mk('全部对齐到播放头', () => ops.alignClips(this.store, null, 'playhead')),
      mk('设置速度…', () => this.app.clip.speedDialog()),
      mk('删除所选', () => this.app.edit.deleteSelection(false)),
    );
    body.append(section('批量', actions).el);
    const tr = h('div', { style: { padding: '4px 8px' } });
    const speedRow = sliderRow({
      label: '速度', value: 1, min: 0.1, max: 4, step: 0.05, unit: 'x',
      onChange: (v) => { ops.setClipSpeed(this.store, null, v); },
    });
    tr.append(speedRow.el, h('div', { class: 'insp-tip' }, '速度以「已用源时长」为基准换算，修改后片段会变长或变短。'));
    body.append(section('速度', tr).el);
    this.body.append(body);
  }

  /* ------------------------------------------------------------ 单片段 ---- */

  renderClip(clip) {
    const s = this.store;
    const p = s.project;
    const track = trackById(p, clip.trackId);
    const tLocal = clamp(s.playhead - clip.start, 0, clip.duration);
    const kindLabel = { video: '视频', audio: '音频', image: '图片', text: '文字', solid: '纯色' }[clip.kind] || clip.kind;
    const media = clip.mediaId ? p.media.find((m) => m.id === clip.mediaId) : null;

    // 头部信息
    const info = h('div', { style: { padding: '8px 8px 4px' } },
      h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '4px' } },
        h('span', { class: 'panel-title', style: { color: 'var(--accent)' } }, kindLabel),
        h('span', { class: 'tiny dim' }, track ? `${track.name}${track.label ? ' · ' + track.label : ''}` : ''),
      ),
      h('div', { class: 'tiny dim mono' },
        `${fmtTC(clip.start, p.fps)} → ${fmtTC(clip.start + clip.duration, p.fps)}  (${fmtDur(clip.duration)})`,
      ),
    );
    this.body.append(info);

    /* --- 时间 --- */
    const timeBody = h('div', {});
    timeBody.append(
      h('div', { class: 'row' },
        h('div', { class: 'lbl' }, '起点'),
        h('div', { class: 'val' }, [
          h('input', {
            type: 'text', class: 'mono', style: { width: '82px' }, value: fmtTC(clip.start, p.fps),
            title: '时间码 HH:MM:SS:FF',
            onchange: (e) => {
              const t = parseTCInput(e.target.value, p.fps);
              if (t != null) { s.begin('修改起点'); ops.trimLeft(clip, t); s.commit(); }
            },
          }),
          h('button', { class: 'btn small ghost', title: '移到播放头', onclick: () => {
            s.begin('移到播放头'); clip.start = Math.max(0, s.playhead); ops.finalizePlacement(p, clip); s.commit();
          } }, '⟵播放头'),
        ]),
      ),
      sliderRow({
        label: '时长', value: clip.duration, min: 0.04, max: Math.max(10, clip.duration * 2 + 10), step: 0.01, unit: 's', digits: 2,
        onInput: (v) => { s.live(); clip.duration = Math.max(0.04, v); },
        onChange: (v) => { s.begin('修改时长'); clip.duration = Math.max(0.04, v); s.commit(); },
      }).el,
      sliderRow({
        label: '速度', value: clip.speed || 1, min: 0.05, max: 8, step: 0.01, unit: 'x',
        onInput: () => { }, onChange: (v) => { ops.setClipSpeed(s, [clip.id], v); this.render(); },
      }).el,
      rowEl('源入点', h('div', { style: { display: 'flex', gap: '4px' } },
        h('span', { class: 'mono tiny', style: { color: 'var(--tx-2)' } }, fmtTC(clip.inPoint, p.fps)),
        media ? h('span', { class: 'tiny dim' }, ` / ${fmtDur(media.duration)}`) : null)),
    );
    if (media) {
      timeBody.append(h('div', { class: 'insp-tip' }, `素材：${media.file || media.name}${media.missing ? '（已丢失，需重新链接）' : ''}`));
    }
    this.body.append(section('时间', timeBody).el);

    /* --- 变换 --- */
    if (clip.kind !== 'audio') {
      this.body.append(this.buildTransform(clip, tLocal));
      this.body.append(this.buildCrop(clip, tLocal));
    }

    /* --- 文字 --- */
    if (clip.kind === 'text') this.body.append(this.buildText(clip, tLocal));

    /* --- 音频 --- */
    if (clip.kind === 'audio' || clip.kind === 'video') this.body.append(this.buildAudio(clip, tLocal));

    /* --- 特效 --- */
    this.body.append(this.buildEffects(clip, tLocal));

    /* --- 转场 --- */
    if (clip.kind !== 'audio') this.body.append(this.buildTransition(clip));

    /* --- 混合 --- */
    if (clip.kind !== 'audio') {
      const mix = h('div', {});
      mix.append(selectRow({
        label: '混合模式', value: clip.blend || 'normal', options: BLENDS,
        onChange: (v) => { s.begin('混合模式'); clip.blend = v; s.commit(); },
      }).el);
      this.body.append(section('混合', mix, { collapsed: true }).el);
    }
  }

  buildTransform(clip, tLocal) {
    const s = this.store;
    const p = s.project;
    const props = [
      { label: 'X 位置', path: 'transform.x', min: -p.width, max: p.width, step: 1, unit: 'px', digits: 0 },
      { label: 'Y 位置', path: 'transform.y', min: -p.height, max: p.height, step: 1, unit: 'px', digits: 0 },
      { label: '缩放', path: 'transform.scale', min: 0.05, max: 4, step: 0.01, unit: '', digits: 2 },
      { label: '旋转', path: 'transform.rotate', min: -180, max: 180, step: 1, unit: '°', digits: 0 },
      { label: '不透明度', path: 'transform.opacity', min: 0, max: 1, step: 0.01, unit: '', digits: 2 },
    ];
    const wrap = h('div', {});
    for (const def of props) {
      wrap.append(this.kfRow(clip, def, tLocal));
    }
    const head = h('div', { style: { display: 'flex', gap: '4px', padding: '2px 8px 6px' } },
      h('button', { class: 'btn small', onclick: () => ops.resetTransform(s, [clip.id]) }, '重置'),
      h('button', { class: 'btn small', onclick: () => { s.begin('居中'); clip.transform.x = 0; clip.transform.y = 0; s.commit(); } }, '居中'),
    );
    wrap.append(head);
    return section('变换', wrap).el;
  }

  kfRow(clip, def, tLocal) {
    const s = this.store;
    const path = def.path;
    const on = hasKF(clip, path);
    const atKF = on && (clip.kf[path] || []).some((k) => Math.abs(k.t - tLocal) < 0.02);
    const kfBtn = h('button', {
      class: `kf ${on ? 'on' : ''}`,
      'data-path': path,
      title: on ? '当前属性已有关键帧：点击在播放头处添加/删除关键帧' : '启用关键帧',
    }, icon(on ? 'diamondFill' : 'diamond', 11));
    kfBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      s.begin('关键帧');
      const added = toggleKFAt(clip, path, tLocal);
      s.commit();
      toast(added ? '已在播放头添加关键帧' : '已移除该处关键帧');
      this.render();
    });

    const value = clipProp(clip, path, tLocal) ?? 0;
    const row = sliderRow({
      label: def.label, value, min: def.min, max: def.max, step: def.step, unit: def.unit, digits: def.digits ?? 2,
      onInput: (v) => {
        if (!this._editing) { s.begin(def.label); this._editing = true; }
        setClipProp(clip, path, v, tLocal, { autoKey: hasKF(clip, path) });
        s.live(def.label);
      },
      onChange: (v) => {
        if (!this._editing) { s.begin(def.label); this._editing = true; }
        setClipProp(clip, path, v, tLocal, { autoKey: hasKF(clip, path) });
        this._editing = false;
        s.commit(def.label);
        this.render();
      },
    });
    row.el.insertBefore(kfBtn, row.el.children[1]);
    if (atKF) row.el.style.background = 'rgba(227,163,60,.06)';
    return row.el;
  }

  buildCrop(clip, tLocal) {
    const s = this.store;
    const c = clip.crop || { l: 0, t: 0, r: 0, b: 0 };
    const mk = (key, label) => sliderRow({
      label, value: c[key] || 0, min: 0, max: 0.9, step: 0.005, digits: 3,
      onInput: (v) => { if (!this._cropEdit) { s.begin('裁切'); this._cropEdit = true; } c[key] = v; s.live(); },
      onChange: (v) => { if (!this._cropEdit) { s.begin('裁切'); this._cropEdit = true; } c[key] = v; this._cropEdit = false; s.commit('裁切'); },
    }).el;
    const wrap = h('div', {});
    wrap.append(mk('l', '左'), mk('r', '右'), mk('t', '上'), mk('b', '下'));
    wrap.append(h('div', { style: { padding: '2px 8px 6px', display: 'flex', gap: '4px' } },
      h('button', { class: 'btn small', onclick: () => { s.begin('重置裁切'); clip.crop = { l: 0, t: 0, r: 0, b: 0 }; s.commit(); } }, '重置裁切'),
      h('button', { class: 'btn small', onclick: () => this.app.clip.fitFill() }, '裁切铺满')));
    return section('裁切', wrap, { collapsed: true }).el;
  }

  buildText(clip, tLocal) {
    const s = this.store;
    const t = clip.text;
    const wrap = h('div', {});
    const ta = h('textarea', { rows: 3, style: { width: '100%', fontSize: '12px' }, placeholder: '输入文字，回车换行' });
    ta.value = t.content || '';
    const commitText = debounce(() => {
      s.begin('修改文字');
      const v = ta.value;
      clip.text.content = v;
      clip.name = v.split('\n')[0].slice(0, 30) || '文字';
      s.commit();
    }, 400);
    ta.addEventListener('input', commitText);
    wrap.append(h('div', { class: 'row', style: { alignItems: 'flex-start' } },
      h('div', { class: 'lbl' }, '内容'), h('div', { class: 'val' }, ta)));
    wrap.append(selectRow({ label: '字体', value: t.font, options: FONTS, onChange: (v) => { s.begin('字体'); t.font = v; s.commit(); } }).el);
    wrap.append(sliderRow({
      label: '字号', value: t.size, min: 8, max: 400, step: 1, digits: 0, unit: 'px',
      onInput: (v) => { if (!this._tEdit) { s.begin('字号'); this._tEdit = true; } t.size = v; s.live(); },
      onChange: (v) => { if (!this._tEdit) { s.begin('字号'); this._tEdit = true; } t.size = v; this._tEdit = false; s.commit('字号'); this.render(); },
    }).el);
    wrap.append(selectRow({
      label: '字重', value: String(t.weight),
      options: [{ value: '300', label: '细' }, { value: '400', label: '常规' }, { value: '600', label: '中粗' }, { value: '700', label: '粗' }, { value: '900', label: '特粗' }],
      onChange: (v) => { s.begin('字重'); t.weight = Number(v); s.commit(); },
    }).el);
    const alignSeg = h('div', { class: 'seg' });
    for (const [v, ic, label] of [['left', 'alignLeft', '左对齐'], ['center', 'alignHC', '居中'], ['right', 'alignRight', '右对齐']]) {
      const b = h('button', { class: t.align === v ? 'on' : '', title: label }, icon(ic, 12));
      b.addEventListener('click', () => { s.begin('对齐'); t.align = v; s.commit(); this.render(); });
      alignSeg.append(b);
    }
    wrap.append(rowEl('对齐', alignSeg));
    wrap.append(colorRow({ label: '颜色', value: t.color, onChange: (v) => { s.begin('文字颜色'); t.color = v; s.commit(); } }).el);
    wrap.append(colorRow({ label: '背景板', value: t.bg === 'transparent' ? '#000000' : t.bg, onChange: (v) => { s.begin('文字背景'); t.bg = v; t.bgPad = t.bgPad || 0.4; s.commit(); } }).el);
    wrap.append(h('div', { style: { padding: '0 8px 4px' } },
      h('button', { class: 'btn small', onclick: () => { s.begin('去除背景'); t.bg = 'transparent'; s.commit(); this.render(); } }, '去除背景板')));
    wrap.append(sliderRow({
      label: '描边', value: t.strokeWidth, min: 0, max: 20, step: 0.5, digits: 1, unit: 'px',
      onInput: (v) => { t.strokeWidth = v; s.live(); },
      onChange: (v) => { s.begin('描边'); t.strokeWidth = v; s.commit(); },
    }).el);
    wrap.append(colorRow({ label: '描边色', value: t.stroke, onChange: (v) => { s.begin('描边颜色'); t.stroke = v; s.commit(); } }).el);
    wrap.append(sliderRow({
      label: '阴影', value: t.shadow, min: 0, max: 1, step: 0.01, digits: 2,
      onInput: (v) => { t.shadow = v; s.live(); },
      onChange: (v) => { s.begin('阴影'); t.shadow = v; s.commit(); },
    }).el);
    wrap.append(sliderRow({
      label: 'X 位置', value: t.x, min: 0, max: 1, step: 0.005, digits: 3,
      onInput: (v) => { t.x = v; s.live(); },
      onChange: (v) => { s.begin('文字位置'); t.x = v; s.commit(); },
    }).el);
    wrap.append(sliderRow({
      label: 'Y 位置', value: t.y, min: 0, max: 1, step: 0.005, digits: 3,
      onInput: (v) => { t.y = v; s.live(); },
      onChange: (v) => { s.begin('文字位置'); t.y = v; s.commit(); },
    }).el);
    wrap.append(selectRow({
      label: '入场动画', value: t.anim || 'none',
      options: [
        { value: 'none', label: '无' }, { value: 'fade', label: '淡入淡出' }, { value: 'up', label: '上滑' },
        { value: 'down', label: '下滑' }, { value: 'pop', label: '弹出' }, { value: 'blur', label: '模糊聚焦' },
        { value: 'type', label: '打字机' },
      ],
      onChange: (v) => { s.begin('动画'); t.anim = v; s.commit(); },
    }).el);
    return section('文字', wrap).el;
  }

  buildAudio(clip, tLocal) {
    const s = this.store;
    const wrap = h('div', {});
    const volPath = 'volume';
    const on = hasKF(clip, volPath);
    const kfBtn = h('button', { class: `kf ${on ? 'on' : ''}`, 'data-path': volPath, title: '音量关键帧' }, icon(on ? 'diamondFill' : 'diamond', 11));
    kfBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      s.begin('音量关键帧');
      toggleKFAt(clip, volPath, tLocal);
      s.commit();
      this.render();
    });
    const vol = sliderRow({
      label: '音量', value: clipProp(clip, volPath, tLocal) ?? 1, min: 0, max: 2, step: 0.01, digits: 2,
      onInput: (v) => { if (!this._aEdit) { s.begin('音量'); this._aEdit = true; } setClipProp(clip, volPath, v, tLocal, { autoKey: hasKF(clip, volPath) }); s.live(); },
      onChange: (v) => { if (!this._aEdit) { s.begin('音量'); this._aEdit = true; } setClipProp(clip, volPath, v, tLocal, { autoKey: hasKF(clip, volPath) }); this._aEdit = false; s.commit('音量'); },
    });
    vol.el.insertBefore(kfBtn, vol.el.children[1]);
    wrap.append(vol.el);
    wrap.append(sliderRow({
      label: '淡入', value: clip.fadeIn || 0, min: 0, max: Math.max(2, clip.duration), step: 0.05, digits: 2, unit: 's',
      onInput: (v) => { clip.fadeIn = v; s.live(); },
      onChange: (v) => { s.begin('淡入'); clip.fadeIn = v; s.commit(); this.render(); },
    }).el);
    wrap.append(sliderRow({
      label: '淡出', value: clip.fadeOut || 0, min: 0, max: Math.max(2, clip.duration), step: 0.05, digits: 2, unit: 's',
      onInput: (v) => { clip.fadeOut = v; s.live(); },
      onChange: (v) => { s.begin('淡出'); clip.fadeOut = v; s.commit(); this.render(); },
    }).el);
    wrap.append(toggleRow({
      label: '静音此片段', value: !!clip.muted,
      onChange: (v) => { s.begin('静音'); clip.muted = v; s.commit(); },
    }).el);
    return section('声音', wrap).el;
  }

  buildEffects(clip, tLocal) {
    const s = this.store;
    const wrap = h('div', {});
    const addBtn = h('button', { class: 'btn small', style: { marginLeft: '8px' } }, icon('plus', 11));
    addBtn.append(' 添加');
    addBtn.addEventListener('click', () => this.openEffectPicker(clip));

    if (!clip.effects.length) {
      wrap.append(h('div', { class: 'insp-tip' }, '还没有特效。叠加调色、风格或抠像效果，可逐项调整参数。'));
    }
    clip.effects.forEach((fx, i) => {
      const def = effects.get(fx.type);
      const item = h('div', { class: `fx-item ${fx.enabled === false ? 'fx-off' : ''}` });
      const head = h('div', { class: 'fx-head' },
        h('input', {
          type: 'checkbox', checked: fx.enabled !== false, title: '启用',
          onchange: (e) => { s.begin('启用特效'); fx.enabled = e.target.checked; s.commit(); },
        }),
        h('span', { class: 'nm' }, def ? def.name : fx.type),
        h('button', { class: 'btn ghost icon small', title: '上移', onclick: () => ops.moveEffect(s, clip.id, fx.id, -1) }, icon('arrowUp', 11)),
        h('button', { class: 'btn ghost icon small', title: '下移', onclick: () => ops.moveEffect(s, clip.id, fx.id, 1) }, icon('arrowDown', 11)),
        h('button', { class: 'btn ghost icon small', title: '删除', onclick: () => ops.removeEffect(s, clip.id, fx.id) }, icon('close', 11)),
      );
      item.append(head);
      if (def && def.params.length) {
        const body = h('div', { class: 'fx-body' });
        for (const p of def.params) {
          const val = fx.params[p.key] ?? p.default;
          if (p.type === 'range') {
            body.append(sliderRow({
              label: p.label, value: val, min: p.min, max: p.max, step: p.step, digits: p.step < 0.05 ? 3 : 2, unit: p.unit || '',
              onInput: (v) => { fx.params[p.key] = v; s.live(); },
              onChange: (v) => { s.begin('特效参数'); fx.params[p.key] = v; s.commit('特效参数'); },
            }).el);
          } else if (p.type === 'select') {
            body.append(selectRow({
              label: p.label, value: val, options: p.options || [],
              onChange: (v) => { s.begin('特效参数'); fx.params[p.key] = v; s.commit(); },
            }).el);
          } else if (p.type === 'toggle') {
            body.append(toggleRow({
              label: p.label, value: !!val,
              onChange: (v) => { s.begin('特效参数'); fx.params[p.key] = v; s.commit(); },
            }).el);
          } else if (p.type === 'color') {
            body.append(colorRow({
              label: p.label, value: val,
              onChange: (v) => { fx.params[p.key] = v; s.live(); },
            }).el);
          }
        }
        item.append(body);
      }
      wrap.append(item);
    });

    const right = h('div', { style: { display: 'flex' } }, addBtn);
    return section(`特效${clip.effects.length ? ` (${clip.effects.length})` : ''}`, wrap, { right }).el;
  }

  buildTransition(clip) {
    const s = this.store;
    const tr = clip.transitionIn;
    const wrap = h('div', {});
    if (tr) {
      wrap.append(selectRow({
        label: '类型', value: tr.type,
        options: transitions.all().map((t) => ({ value: t.id, label: t.name })),
        onChange: (v) => { s.begin('转场类型'); tr.type = v; s.commit(); },
      }).el);
      wrap.append(sliderRow({
        label: '时长', value: tr.duration, min: 0.08, max: Math.max(1, Math.min(clip.duration, 4)), step: 0.02, digits: 2, unit: 's',
        onInput: (v) => { tr.duration = v; s.live(); },
        onChange: (v) => { s.begin('转场时长'); tr.duration = v; s.commit(); },
      }).el);
      wrap.append(h('div', { style: { padding: '2px 8px 6px' } },
        h('button', { class: 'btn small danger', onclick: () => ops.removeTransition(s, clip.id) }, '移除转场')));
    } else {
      wrap.append(h('div', { class: 'insp-tip' }, '该片段与前一相邻片段之间尚无转场。'));
      wrap.append(h('div', { style: { padding: '2px 8px 6px' } },
        h('button', { class: 'btn small', onclick: () => { ops.addTransition(s, clip.id, 'crossfade', 0.6); toast('已添加交叉溶解'); } }, '添加交叉溶解'),
        h('button', { class: 'btn small', onclick: () => ops.addTransition(s, clip.id, 'dipblack', 0.8) }, '渐隐至黑')));
    }
    return section('转场', wrap).el;
  }

  /* --------------------------------------------------------- 特效选择器 ---- */

  openEffectPicker(clip) {
    const cats = effects.categories();
    const body = h('div', {});
    const tabs = h('div', { class: 'seg', style: { marginBottom: '8px' } });
    const listBox = h('div', { class: 'fx-grid' });
    let active = cats[0];
    const paint = () => {
      tabs.replaceChildren(...cats.map((c) => {
        const b = h('button', { class: c === active ? 'on' : '' }, c);
        b.addEventListener('click', () => { active = c; paint(); });
        return b;
      }));
      listBox.replaceChildren();
      for (const def of effects.all().filter((d) => d.category === active)) {
        const card = h('button', { class: 'fx-card' },
          h('span', { class: 'ico' }, icon(effectIcon(def)), h('span', {}, def.name)));
        card.addEventListener('click', () => {
          const inst = effects.make(def.id);
          ops.addEffectTo(this.store, [clip.id], inst);
          ctl.close();
          toast(`已添加特效：${def.name}`);
        });
        listBox.append(card);
      }
      if (!listBox.children.length) listBox.append(h('div', { class: 'hint' }, '该分类暂无特效'));
    };
    paint();
    const ctl = modal({ title: '添加特效', width: 520, body: h('div', {}, tabs, listBox) });
  }
}

function effectIcon(def) {
  if (def.kind === 'pixel') return 'grid';
  if (def.kind === 'matrix') return 'rotate';
  if (def.category === '调色') return 'sliders';
  return 'effects';
}

function parseTCInput(str, fps) {
  if (!str) return null;
  const parts = String(str).split(':').map((x) => parseFloat(x));
  if (parts.some((n) => isNaN(n))) return null;
  if (parts.length === 4) return parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / fps;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

void contentEnd; void sourceDuration; void DEFAULT_TRANSFORM; void CLIP_KINDS; void FPS_PRESETS; void fmtNum;
