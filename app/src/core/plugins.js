/**
 * 插件宿主。
 * 目录结构：plugins/<id>/plugin.json + main 指向的 ES Module。
 * 模块默认导出 activate(api) / 可选 deactivate()。
 */
import { Emitter } from './util.js';

const LS_KEY = 'dkc.plugins.v1';

export class PluginHost extends Emitter {
  constructor({ effects, transitions, commands, store }) {
    super();
    this.effects = effects;
    this.transitions = transitions;
    this.commands = commands;
    this.store = store;
    this.manifests = [];
    this.loaded = new Map(); // id -> {manifest, panels: [], exporters: [], disposers: [], deactivate}
    this.enabled = new Set(this._readEnabled());
    this.errors = [];
    this.baseUrl = new URL('../../plugins/', import.meta.url);
  }

  _readEnabled() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  }

  _writeEnabled() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(Array.from(this.enabled))); } catch { }
  }

  isEnabled(id) {
    const m = this.manifests.find((x) => x.id === id);
    if (!m) return false;
    if (!this._readEnabled().length) return m.default !== false;
    return this.enabled.has(id);
  }

  async discover() {
    try {
      const res = await fetch(new URL('plugins.json', this.baseUrl), { cache: 'no-cache' });
      if (!res.ok) throw new Error('plugins.json 不可用');
      const data = await res.json();
      this.manifests = (data.plugins || []).map((p) => ({
        ...p,
        dir: p.dir || p.id,
        main: p.main || 'index.js',
      }));
    } catch (e) {
      this.manifests = [];
      this.errors.push('插件清单读取失败：' + e.message);
    }
    return this.manifests;
  }

  async loadAll() {
    await this.discover();
    for (const m of this.manifests) {
      if (!this.isEnabled(m.id)) continue;
      try { await this.load(m); } catch (e) { this.errors.push(`${m.name || m.id}：${e.message}`); console.error('[plugin]', m.id, e); }
    }
    this.emit('change');
    return this.loaded;
  }

  async load(manifest) {
    if (this.loaded.has(manifest.id)) return this.loaded.get(manifest.id);
    const url = new URL(`${manifest.dir}/${manifest.main}`, this.baseUrl).href;
    const mod = await import(/* @vite-ignore */ `${url}?v=${encodeURIComponent(manifest.version || '1')}`);
    const entry = { manifest, panels: [], exporters: [], disposers: [], deactivate: mod.deactivate || null };
    const api = this._makeApi(manifest, entry);
    if (typeof mod.activate === 'function') await mod.activate(api);
    else if (typeof mod.default === 'function') await mod.default(api);
    else throw new Error('插件没有导出 activate(api)');
    this.loaded.set(manifest.id, entry);
    return entry;
  }

  _makeApi(manifest, entry) {
    const self = this;
    return {
      version: manifest.version || '0.0.0',
      host: { name: 'DreikanterCut', api: 1 },
      store: this.store,
      effects: this.effects,
      transitions: this.transitions,
      registerEffect(def) {
        const d = self.effects.register({ ...def, plugin: manifest.id });
        entry.disposers.push(() => self.effects.unregister(d.id));
        return d;
      },
      registerTransition(def) {
        const d = self.transitions.register({ ...def, plugin: manifest.id });
        entry.disposers.push(() => self.transitions.unregister(d.id));
        return d;
      },
      registerPanel(def) {
        entry.panels.push({ ...def, plugin: manifest.id });
        self.emit('panel', def);
      },
      registerCommand(def) {
        const id = def.id.includes('.') ? def.id : `${manifest.id}.${def.id}`;
        self.commands.register({ ...def, id, plugin: manifest.id });
        entry.disposers.push(() => self.commands.unregister(id));
      },
      registerExporter(def) {
        entry.exporters.push({ ...def, plugin: manifest.id });
      },
      toast: (msg, level) => self.store.emit('toast', { msg, level }),
      log: (...args) => console.log(`[${manifest.id}]`, ...args),
      get project() { return self.store.project; },
      get ui() { return self.store; },
    };
  }

  async unload(id) {
    const e = this.loaded.get(id);
    if (!e) return;
    try { if (e.deactivate) await e.deactivate(); } catch { }
    for (const d of e.disposers) { try { d(); } catch { } }
    this.loaded.delete(id);
    this.emit('change');
  }

  async setEnabled(id, on) {
    const list = new Set(this._readEnabled());
    if (on) list.add(id);
    else list.delete(id);
    this.enabled = list;
    this._writeEnabled();
    if (on) {
      const m = this.manifests.find((x) => x.id === id);
      if (m) { try { await this.load(m); } catch (e) { this.errors.push(e.message); } }
    } else {
      await this.unload(id);
    }
    this.emit('change');
  }

  allPanels() {
    const out = [];
    for (const [, e] of this.loaded) out.push(...e.panels);
    return out;
  }

  allExporters() {
    const out = [];
    for (const [, e] of this.loaded) out.push(...e.exporters);
    return out;
  }
}
