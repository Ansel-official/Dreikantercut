/**
 * 图标集：统一 24x24 viewBox、1.6 描边、圆角端点。
 * 全部为手写几何路径，不依赖任何图标库。
 */

const NS = 'http://www.w3.org/2000/svg';

const P = {
  media: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 9h18M8 5v4M16 5v4"/>',
  effects: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/><circle cx="12" cy="12" r="3.2"/>',
  transitions: '<path d="M4 6v12M20 6v12"/><path d="M8 12h8M8 12l2.5-2.5M8 12l2.5 2.5M16 12l-2.5-2.5M16 12l-2.5 2.5"/>',
  text: '<path d="M5 6h14M12 6v13M9 19h6"/>',
  plugins: '<path d="M9 4v3.2a1.8 1.8 0 0 0 3.6 0V4h4v4h3.2a1.8 1.8 0 0 1 0 3.6H20v4h-3.4a1.8 1.8 0 0 0 0 3.6V20h-4v-2.4a1.8 1.8 0 0 0-3.6 0V20H5v-4h3.2a1.8 1.8 0 0 0 0-3.6H5V4z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4L5.3 5.3"/>',
  select: '<path d="M5 3l6 16 2.2-6.2L19.4 11z"/>',
  blade: '<path d="M6 4l6 6M18 4l-6 6"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="19" r="2"/><path d="M7.5 17.5L10 14M16.5 17.5L14 14"/>',
  ripple: '<path d="M3 12h6M15 12h6"/><path d="M9 8v8M15 8v8"/><path d="M6 12l-2.5-2.5M6 12l-2.5 2.5M18 12l2.5-2.5M18 12l2.5 2.5"/>',
  hand: '<path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V11m0-1V4.5a1.5 1.5 0 0 1 3 0V11m0-.5V6a1.5 1.5 0 0 1 3 0v7.5c0 4-2.5 7-6 7s-6-3-6-7V10a1.5 1.5 0 0 1 3 0v1"/>',
  zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M8 10.5h5M10.5 8v5"/>',
  play: '<path d="M7 4.5l12 7.5-12 7.5z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 4.5h3.5v15H7zM13.5 4.5H17v15h-3.5z" fill="currentColor" stroke="none"/>',
  start: '<path d="M6 4.5h2v15H6z" fill="currentColor" stroke="none"/><path d="M20 4.5L9 12l11 7.5z" fill="currentColor" stroke="none"/>',
  end: '<path d="M16 4.5h2v15h-2z" fill="currentColor" stroke="none"/><path d="M4 4.5L15 12 4 19.5z" fill="currentColor" stroke="none"/>',
  stepBack: '<path d="M17 5L8 12l9 7z" fill="currentColor" stroke="none"/>',
  stepFwd: '<path d="M7 5l9 7-9 7z" fill="currentColor" stroke="none"/>',
  prevCut: '<path d="M5 4v16"/><path d="M19 5l-8 7 8 7z" fill="currentColor" stroke="none"/>',
  nextCut: '<path d="M19 4v16"/><path d="M5 5l8 7-8 7z" fill="currentColor" stroke="none"/>',
  undo: '<path d="M8 8H5V5"/><path d="M5.5 8.5A8 8 0 1 1 4.6 15"/>',
  redo: '<path d="M16 8h3V5"/><path d="M18.5 8.5A8 8 0 1 0 19.4 15"/>',
  magnet: '<path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z"/>',
  link: '<path d="M10 13a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7L11.5 6"/><path d="M14 11a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7L12.5 18"/>',
  lock: '<rect x="4.5" y="10" width="15" height="10" rx="1.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="4.5" y="10" width="15" height="10" rx="1.5"/><path d="M8 10V7a4 4 0 0 1 7.4-2"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.5 6.2A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3 3.7M6.3 7.9A17 17 0 0 0 2.5 12S6 18 12 18a9 9 0 0 0 3.4-.6"/>',
  volume: '<path d="M4 9.5h3L12 5v14l-5-4.5H4z"/><path d="M16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5h3L12 5v14l-5-4.5H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  solo: '<path d="M6 4v16"/><path d="M18 5.5a4.5 4.5 0 0 0-8 3c0 4 8 2.5 8 6.5a4.5 4.5 0 0 1-8 3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="1.5"/><path d="M15 5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15"/>',
  export: '<path d="M12 3v11M8 10.5l4 3.5 4-3.5"/><path d="M4 17v2.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V17"/>',
  save: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3h10L21 8.5v11A1.5 1.5 0 0 1 19.5 21h-14A1.5 1.5 0 0 1 4 19.5z"/><path d="M8 3v6h7V3M8 15h8v6H8z"/>',
  open: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h9A1.5 1.5 0 0 1 21 10v9.5A1.5 1.5 0 0 1 19.5 21h-15A1.5 1.5 0 0 1 3 19.5z"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><circle cx="8.5" cy="10" r="1.6"/><path d="M3.5 17l5-5 4 4 3-2.5 5 4.5"/>',
  music: '<path d="M9 18V6l10-2.5V15"/><circle cx="6.5" cy="18.5" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  down: '<path d="M6 9.5l6 6 6-6"/>',
  right: '<path d="M9.5 6l6 6-6 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  diamond: '<path d="M12 4l7 8-7 8-7-8z"/>',
  diamondFill: '<path d="M12 4l7 8-7 8-7-8z" fill="currentColor"/>',
  marker: '<path d="M6 3v18"/><path d="M6 4h12l-2.5 4L18 12H6z" fill="currentColor" stroke="none"/>',
  fullscreen: '<path d="M4 9V4h5M20 15v5h-5M15 4h5v5M9 20H4v-5"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5"/><rect x="13.5" y="4" width="6.5" height="6.5"/><rect x="4" y="13.5" width="6.5" height="6.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  more: '<circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8v.2"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4h-4"/>',
  download: '<path d="M12 3v12M7.5 10.5L12 15l4.5-4.5"/><path d="M4 18.5V20h16v-1.5"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M2 6h14a2 2 0 0 1 2 2v14"/>',
  rotate: '<path d="M4 9a8 8 0 1 1 1 7"/><path d="M4 4v5h5"/>',
  speed: '<path d="M12 20a8 8 0 1 1 8-8"/><path d="M12 12l4.5-3.5"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  sliders: '<path d="M5 4v6M5 14v6M12 4v10M12 18v2M19 4v3M19 11v9"/><circle cx="5" cy="12" r="2"/><circle cx="12" cy="16" r="2"/><circle cx="19" cy="9" r="2"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.3 0 1.8-.9 1.8-1.8 0-1.7 1.2-2.5 2.6-2.5H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3z"/><circle cx="8" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="7.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="16" cy="10" r="1.2" fill="currentColor" stroke="none"/>',
  key: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9M17.5 12v4M20 12v3"/>',
  code: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M15 4v16"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4l-8.5 8.5"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  alignLeft: '<path d="M4 6h16M4 12h10M4 18h13"/>',
  alignHC: '<path d="M4 6h16M7 12h10M5.5 18h13"/>',
  alignRight: '<path d="M4 6h16M10 12h10M7 18h13"/>',
  drop: '<path d="M12 3.5s6 6.5 6 10.5a6 6 0 0 1-12 0c0-4 6-10.5 6-10.5z"/>',
  folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.5h8.5A1.5 1.5 0 0 1 21 10v8.5A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="1.5"/><path d="M7 9.5l2.5 2.5L7 14.5M12.5 15h4"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  reset: '<path d="M4 10a8 8 0 1 1 2 6"/><path d="M4 4v6h6"/>',
  wave: '<path d="M3 12h2l1.5-5 2 12 2.5-9 2 6 2-8 2 10 2-4h2"/>',
  scissors: '<circle cx="6" cy="6" r="2.4"/><circle cx="6" cy="18" r="2.4"/><path d="M8 7.6L20 18M20 6L8 16.4"/>',
  time: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3.5 2"/>',
};

export function icon(name, size = 16, cls = '') {
  const inner = P[name] || P.info;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  svg.innerHTML = inner;
  return svg;
}

export function iconButton(name, { title = '', size = 13, cls = 'btn icon small', onClick } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.title = title;
  b.appendChild(icon(name, size));
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

export const ICON_NAMES = Object.keys(P);
