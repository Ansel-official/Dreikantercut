/**
 * 通用 UI 控件：提示、模态框、属性行。
 * 所有控件保持 1px 描边 + 2px 圆角的克制风格。
 */
import { h, clamp, fmtNum, isNum } from '../core/util.js';
import { icon } from '../core/icons.js';

/* --------------------------------------------------------------- 提示 ---- */

export function toast(msg, level = 'info', title = '') {
  const root = document.getElementById('toastRoot');
  if (!root) return;
  const el = h('div', { class: `toast ${level}` },
    title ? h('div', { class: 't' }, title) : null,
    h('div', { class: 'd' }, msg));
  root.appendChild(el);
  const life = level === 'err' ? 5200 : 2800;
  setTimeout(() => {
    el.style.transition = 'opacity .18s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 200);
  }, life);
  while (root.children.length > 4) root.firstChild.remove();
}

/* ------------------------------------------------------------- 模态框 ---- */

export function modal({ title = '', body = null, footer = null, width = null, dismissible = true, onClose = null, className = '' } = {}) {
  const root = document.getElementById('modalRoot');
  const back = h('div', { class: 'modal-back' });
  const box = h('div', { class: `modal ${className}` }, [
    h('div', { class: 'modal-head' },
      h('div', { class: 't' }, title),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn ghost icon small', title: '关闭 (Esc)', onclick: () => close() }, icon('close', 12))),
    h('div', { class: 'modal-body' }, body),
    footer ? h('div', { class: 'modal-foot' }, footer) : null,
  ]);
  if (width) box.style.width = typeof width === 'number' ? width + 'px' : width;
  back.appendChild(box);
  if (dismissible) {
    back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  }
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  root.appendChild(back);

  function close() {
    if (!back.isConnected) return;
    document.removeEventListener('keydown', onKey, true);
    back.remove();
    onClose && onClose();
  }
  return { el: box, back, close, body: box.querySelector('.modal-body') };
}

export function confirmDialog({ title = '确认', message = '', okText = '确定', cancelText = '取消', danger = false } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const ctl = modal({
      title,
      width: 420,
      body: h('div', { class: 'hint', style: { fontSize: '12px', lineHeight: '1.8', color: 'var(--tx-2)' } }, message),
      footer: [
        h('div', { class: 'grow' }),
        h('button', { class: 'btn', onclick: () => { settled = true; ctl.close(); resolve(false); } }, cancelText),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => { settled = true; ctl.close(); resolve(true); } }, okText),
      ],
      onClose: () => { if (!settled) resolve(false); },
    });
  });
}

export function promptDialog({ title = '输入', label = '', value = '', placeholder = '', okText = '确定', type = 'text' } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const input = h('input', { type, value, placeholder, style: { width: '100%' } });
    const ctl = modal({
      title,
      width: 420,
      body: h('div', { class: 'field' }, label ? h('label', {}, label) : null, input),
      footer: [
        h('div', { class: 'grow' }),
        h('button', { class: 'btn', onclick: () => { settled = true; ctl.close(); resolve(null); } }, '取消'),
        h('button', {
          class: 'btn primary',
          onclick: () => { settled = true; const v = input.value; ctl.close(); resolve(v); },
        }, okText),
      ],
      onClose: () => { if (!settled) resolve(null); },
    });
    setTimeout(() => { input.focus(); input.select(); }, 30);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { settled = true; const v = input.value; ctl.close(); resolve(v); }
    });
  });
}

/* --------------------------------------------------------------- 行件 ---- */

export function rowEl(label, control, { unit = '', title = '' } = {}) {
  return h('div', { class: 'row', title },
    label ? h('div', { class: 'lbl' }, label) : null,
    h('div', { class: 'val' }, Array.isArray(control) ? control : [control]),
    unit ? h('span', { class: 'unit' }, unit) : null);
}

export function kfButton({ on = false, onClick } = {}) {
  const b = h('button', {
    class: `kf ${on ? 'on' : ''}`,
    title: on ? '删除该属性的关键帧轨道（点击添加/删除关键帧需在属性行左侧）' : '为此属性启用关键帧',
    onclick: (e) => { e.stopPropagation(); onClick && onClick(); },
  }, icon(on ? 'diamondFill' : 'diamond', 11));
  return b;
}

/**
 * 滑杆行：range + 数值 + 可选关键帧开关
 */
export function sliderRow({
  label, value = 0, min = 0, max = 1, step = 0.01, unit = '', digits = 2,
  onInput, onChange, kf = null, id = '',
}) {
  const num = h('input', { type: 'text', value: fmtNum(value, digits), class: 'mono', style: { width: '52px', textAlign: 'right' } });
  const range = h('input', {
    type: 'range', class: 'slider', min, max, step, value,
  });
  let current = value;
  const emit = (v, final) => {
    current = clamp(v, min, max);
    range.value = String(current);
    num.value = fmtNum(current, digits);
    (final ? onChange : onInput) && (final ? onChange : onInput)(current);
  };
  range.addEventListener('input', () => emit(parseFloat(range.value), false));
  range.addEventListener('change', () => emit(parseFloat(range.value), true));
  range.addEventListener('dblclick', () => emit(0, true));
  num.addEventListener('change', () => {
    const v = parseFloat(num.value.replace(',', '.'));
    if (isNum(v)) emit(v, true);
    else num.value = fmtNum(current, digits);
  });
  num.addEventListener('keydown', (e) => { if (e.key === 'Enter') num.blur(); });
  const wrap = h('div', { class: 'row', 'data-id': id },
    h('div', { class: 'lbl' }, label),
    h('div', { class: 'val' }, [range, num]),
    unit ? h('span', { class: 'unit' }, unit) : null,
    kf ? (kf.el || (kf.el = kfButton({ on: kf.on, onClick: kf.onClick }))) : null);
  return {
    el: wrap,
    set(v) { current = v; range.value = String(v); num.value = fmtNum(v, digits); },
    setKF(on) {
      if (!kf) return;
      kf.on = on;
      kf.el.classList.toggle('on', on);
      kf.el.replaceChildren(icon(on ? 'diamondFill' : 'diamond', 11));
    },
  };
}

export function numberRow({ label, value = 0, min = -Infinity, max = Infinity, step = 1, digits = 2, unit = '', onChange }) {
  const input = h('input', { type: 'text', value: fmtNum(value, digits), class: 'mono', style: { width: '62px', textAlign: 'right' } });
  const commit = () => {
    let v = parseFloat(input.value.replace(',', '.'));
    if (!isNum(v)) v = value;
    v = clamp(v, min, max);
    input.value = fmtNum(v, digits);
    onChange && onChange(v);
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { commit(); input.blur(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const k = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? step * 10 : step);
      let v = clamp((parseFloat(input.value) || 0) + k, min, max);
      input.value = fmtNum(v, digits);
      onChange && onChange(v);
    }
  });
  return { el: rowEl(label, input, { unit }) };
}

export function selectRow({ label, value, options, onChange }) {
  const sel = h('select', { style: { width: '100%' } });
  for (const o of options) {
    sel.appendChild(h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label));
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return { el: rowEl(label, sel), set(v) { sel.value = String(v); } };
}

export function toggleRow({ label, value = false, onChange, hint = '' }) {
  const input = h('input', { type: 'checkbox', checked: !!value });
  input.addEventListener('change', () => onChange(input.checked));
  return {
    el: h('div', { class: 'row' },
      h('div', { class: 'lbl' }, label),
      h('div', { class: 'val' }, [input, hint ? h('span', { class: 'tiny dim' }, hint) : null])),
    set(v) { input.checked = !!v; },
  };
}

export function colorRow({ label, value = '#ffffff', onChange }) {
  const picker = h('input', { type: 'color', value });
  const text = h('input', { type: 'text', value, class: 'mono', style: { flex: '1', minWidth: '0' } });
  picker.addEventListener('input', () => { text.value = picker.value; onChange(picker.value); });
  text.addEventListener('change', () => {
    let v = text.value.trim();
    if (!v.startsWith('#')) v = '#' + v;
    if (/^#[0-9a-f]{6}$/i.test(v)) { picker.value = v; onChange(v); }
    else text.value = picker.value;
  });
  return {
    el: h('div', { class: 'row' },
      h('div', { class: 'lbl' }, label),
      h('div', { class: 'val' }, [picker, text])),
    set(v) { picker.value = v; text.value = v; },
  };
}

export function section(title, bodyNode, { collapsed = false, right = null, id = '' } = {}) {
  const body = h('div', { class: 'insp-body' }, bodyNode);
  const caret = h('span', { class: 'caret', style: { display: 'inline-flex' } }, icon('down', 10));
  const head = h('div', { class: `insp-head ${collapsed ? 'collapsed' : ''}` },
    caret,
    h('span', {}, title),
    h('div', { class: 'grow' }),
    right);
  if (collapsed) body.hidden = true;
  head.addEventListener('click', (e) => {
    if (e.target !== head && e.target.closest('button')) return;
    const next = !body.hidden;
    body.hidden = next;
    head.classList.toggle('collapsed', next);
  });
  const wrap = h('div', { class: 'insp-group', 'data-id': id }, head, body);
  return { el: wrap, body, head };
}

/* ----------------------------------------------------------- 上下文菜单 ---- */

let _menuEl = null;
export function closeMenu() {
  if (_menuEl) { _menuEl.remove(); _menuEl = null; }
}

export function contextMenu(items, x, y) {
  closeMenu();
  const pop = h('div', { class: 'menu-pop' });
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { pop.appendChild(h('div', { class: 'menu-sep' })); continue; }
    const row = h('div', { class: `menu-row ${it.disabled ? 'disabled' : ''}` },
      h('span', { class: 'mi', style: { display: 'inline-flex' } }, it.icon ? icon(it.icon, 13) : null),
      h('span', {}, it.label),
      it.key ? h('span', { class: 'mk' }, it.key) : null);
    if (!it.disabled) {
      row.addEventListener('click', () => { closeMenu(); it.onClick && it.onClick(); });
    }
    pop.appendChild(row);
  }
  document.body.appendChild(pop);
  const rect = pop.getBoundingClientRect();
  pop.style.left = Math.min(x, window.innerWidth - rect.width - 8) + 'px';
  pop.style.top = Math.min(y, window.innerHeight - rect.height - 8) + 'px';
  _menuEl = pop;
  setTimeout(() => {
    const off = (e) => {
      if (_menuEl && !_menuEl.contains(e.target)) { closeMenu(); document.removeEventListener('pointerdown', off, true); }
    };
    document.addEventListener('pointerdown', off, true);
  }, 0);
  return pop;
}

export function badge(text, cls = '') {
  return h('span', { class: `tiny ${cls}`, style: { padding: '0 4px', border: '1px solid var(--line-2)', borderRadius: '2px', color: 'var(--tx-3)' } }, text);
}

export function fieldRow(label, input, hint = '') {
  return h('div', { class: 'field' },
    h('label', {}, label),
    input,
    hint ? h('div', { class: 'hint' }, hint) : null);
}
