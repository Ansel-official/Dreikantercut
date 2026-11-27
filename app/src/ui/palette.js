/**
 * 命令面板（Ctrl+K）：模糊搜索所有命令并执行。
 */
import { h, clamp } from '../core/util.js';
import { all, displayKey, run } from '../core/commands.js';

export function openPalette(app) {
  if (document.querySelector('.palette-back')) return;
  const back = h('div', { class: 'palette-back' });
  const box = h('div', { class: 'palette' });
  const input = h('input', { type: 'text', placeholder: '输入命令，例如 分割 / 导出 / 吸附', autofocus: true });
  const list = h('div', { class: 'pal-list' });
  box.append(input, list);
  back.append(box);
  document.body.append(back);

  let items = [];
  let active = 0;

  const paint = () => {
    const q = input.value.trim().toLowerCase();
    items = all()
      .filter((c) => !c.hidden)
      .filter((c) => {
        if (!q) return true;
        const hay = `${c.title} ${c.group} ${c.id}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 60);
    active = clamp(active, 0, Math.max(0, items.length - 1));
    list.replaceChildren();
    if (!items.length) {
      list.append(h('div', { class: 'pal-empty' }, '没有匹配的命令'));
      return;
    }
    const groups = new Map();
    items.forEach((c, i) => {
      if (!groups.has(c.group)) groups.set(c.group, []);
      groups.get(c.group).push({ c, i });
    });
    for (const [g, arr] of groups) {
      list.append(h('div', { class: 'cat-label', style: { padding: '6px 8px 2px', color: 'var(--tx-4)' } }, g));
      for (const { c, i } of arr) {
        const row = h('div', { class: `pal-item${i === active ? ' active' : ''}` },
          h('span', {}, c.title),
          c.key ? h('span', { class: 'k' }, displayKey(Array.isArray(c.key) ? c.key[0] : c.key)) : null);
        row.addEventListener('pointerenter', () => {
          active = i;
          for (const el of list.querySelectorAll('.pal-item')) el.classList.remove('active');
          row.classList.add('active');
        });
        row.addEventListener('click', () => { close(); run(c.id, app); });
        list.append(row);
      }
    }
  };

  const close = () => back.remove();

  input.addEventListener('input', () => { active = 0; paint(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      active = clamp(active + 1, 0, items.length - 1);
      paint();
      list.querySelector('.pal-item.active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      active = clamp(active - 1, 0, items.length - 1);
      paint();
      list.querySelector('.pal-item.active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const c = items[active];
      if (c) { close(); run(c.id, app); }
    }
  });
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  paint();
  setTimeout(() => input.focus(), 20);
}
