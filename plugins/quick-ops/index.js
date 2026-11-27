/**
 * 插件：批量工具
 * 演示 panel + command 两类扩展点。
 */
export function activate(api) {
  const { store } = api;

  const selected = () => store.selectedClips();
  const btn = (label, fn) => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.style.cssText = 'justify-content:flex-start;margin-bottom:4px;width:100%';
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  };

  const setDuration = (d) => {
    const sel = selected();
    if (!sel.length) return api.toast('先选择片段');
    store.begin('批量设置时长');
    for (const c of sel) c.duration = Math.max(0.04, d);
    store.commit();
    api.toast(`已把 ${sel.length} 个片段设为 ${d}s`);
  };

  const setVolume = (v) => {
    const sel = selected();
    if (!sel.length) return api.toast('先选择片段');
    store.begin('批量设置音量');
    for (const c of sel) c.volume = v;
    store.commit();
  };

  const splitAtMarkers = () => {
    const p = store.project;
    if (!p.markers.length) return api.toast('当前没有标记', 'warn');
    const times = p.markers.map((m) => m.t).sort((a, b) => a - b);
    let count = 0;
    store.begin('按标记切片');
    for (const t of times) {
      const hits = p.clips.filter((c) => t > c.start + 0.02 && t < c.start + c.duration - 0.02);
      for (const c of hits) {
        const delta = t - c.start;
        const right = JSON.parse(JSON.stringify(c));
        right.id = `${c.id}_s${Math.round(t * 1000)}`;
        right.start = t;
        right.inPoint = c.inPoint + delta * (c.speed || 1);
        right.duration = c.duration - delta;
        c.duration = delta;
        p.clips.push(right);
        count++;
      }
    }
    store.commit();
    api.toast(`按 ${times.length} 个标记切出 ${count} 段`);
  };

  api.registerPanel({
    id: 'quick-ops',
    title: '批量工具',
    render(host, app) {
      host.style.cssText = 'display:flex;flex-direction:column;gap:0;padding:2px 0';
      const info = document.createElement('div');
      info.className = 'tiny dim';
      info.style.cssText = 'padding:2px 0 6px';
      const refresh = () => { info.textContent = `已选 ${store.selection.size} 个片段`; };
      refresh();
      store.on('selection', refresh);

      host.append(
        info,
        btn('设为 2 秒', () => setDuration(2)),
        btn('设为 3 秒', () => setDuration(3)),
        btn('设为 5 秒', () => setDuration(5)),
        btn('音量 100%', () => setVolume(1)),
        btn('音量 200%', () => setVolume(2)),
        btn('按标记切片', splitAtMarkers),
        btn('打开命令面板', () => app.view.openPalette()),
      );
    },
  });

  api.registerCommand({
    id: 'batch-duration',
    title: '插件：批量设置所选片段为 3 秒',
    group: '插件',
    run() { setDuration(3); },
  });

  api.registerCommand({
    id: 'split-at-markers',
    title: '插件：按所有标记切片',
    group: '插件',
    run() { splitAtMarkers(); },
  });
}
