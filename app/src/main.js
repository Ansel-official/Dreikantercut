/**
 * 启动入口：装配 store / 媒体池 / 插件 / 界面。
 */
import { Store } from './core/store.js';
import { MediaPool } from './core/media.js';
import { PluginHost } from './core/plugins.js';
import { effects } from './core/effects.js';
import { transitions } from './core/transitions.js';
import * as commands from './core/commands.js';
import * as storage from './core/storage.js';
import { createProject } from './core/model.js';
import { createApp } from './ui/app.js';

const VERSION = '1.1.0';

async function boot() {
  const t0 = performance.now();
  const store = new Store();
  const pool = new MediaPool(store);
  const plugins = new PluginHost({ effects, transitions, commands, store });

  // 恢复上次工程（崩溃/关闭后）
  let recovered = null;
  let initial = null;
  try {
    recovered = await storage.loadAutosave();
  } catch (e) {
    console.warn('[boot] autosave 读取失败', e);
  }
  if (recovered && recovered.project) {
    initial = recovered.project;
  } else {
    initial = createProject('未命名项目');
  }
  store.loadProject(initial, { media: initial.media || [] });

  const app = createApp({ store, pool, plugins });
  app.mount();

  let missing = [];
  if (initial.media?.length) {
    try {
      const r = await storage.rehydrateMedia(pool);
      missing = r.missing || [];
    } catch (e) {
      console.warn('[boot] 素材恢复失败', e);
    }
  }

  // 插件
  try {
    await plugins.loadAll();
  } catch (e) {
    console.warn('[boot] 插件加载失败', e);
  }
  app.refreshEffectBrowsers();

  store.dirty = false;
  app.syncTitle();
  app.ui.timeline?.hardRender();

  if (recovered) {
    toastRestored(recovered, missing, initial);
  }

  window.__DKC = { version: VERSION, store, pool, plugins, app, storage, effects, transitions };
  window.__DKC_READY = true;
  document.documentElement.dataset.dkcReady = '1';
  console.info(`[DreikanterCut] 启动完成 ${(performance.now() - t0).toFixed(0)}ms`);

  if (new URLSearchParams(location.search).has('test')) {
    try {
      const mod = await import('./test-hooks.js');
      mod.installTestHooks(window.__DKC);
      window.__DKC_TEST_READY = true;
    } catch (e) {
      console.error('[test-hooks]', e);
    }
  }
}

function toastRestored(recovered, missing, project) {
  const when = new Date(recovered.at).toLocaleString();
  const el = document.createElement('div');
  el.className = 'toast warn';
  el.innerHTML = `<div class="t">已恢复上次会话</div><div class="d">${project.name} · 保存于 ${when}${missing.length ? ` · ${missing.length} 个素材缺失` : ''}</div>`;
  document.getElementById('toastRoot')?.appendChild(el);
  setTimeout(() => el.remove(), 6000);
}

boot().catch((e) => {
  console.error('[boot]', e);
  const pre = document.getElementById('bootError');
  if (pre) {
    pre.hidden = false;
    pre.textContent = `启动失败：${e && e.stack ? e.stack : e}`;
  }
});
