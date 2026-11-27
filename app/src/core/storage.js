/**
 * 本地持久化：IndexedDB 保存工程与原始素材（Blob），支持自动保存与崩溃恢复。
 * 工程文件（.dkcut）为纯 JSON，素材需重新链接。
 */
const DB_NAME = 'dreikantercut';
const DB_VERSION = 1;

let _db = null;

export function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

async function tx(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    try { result = fn(s); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function req2p(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/* ------------------------------------------------------------ 序列化 ---- */

export function stripProject(project) {
  const p = JSON.parse(JSON.stringify({
    ...project,
    media: (project.media || []).map((m) => {
      const { url, peaks, thumbs, img, ...rest } = m;
      void url; void peaks; void thumbs; void img;
      return rest;
    }),
  }));
  return p;
}

/* --------------------------------------------------------------- 读写 ---- */

export async function saveProject(project, { label = '' } = {}) {
  const data = stripProject(project);
  const rec = {
    id: project.id,
    name: project.name,
    updatedAt: Date.now(),
    createdAt: project.createdAt || Date.now(),
    label,
    fps: project.fps,
    width: project.width,
    height: project.height,
    clips: project.clips.length,
    mediaCount: project.media.length,
    thumb: project.media.find((m) => m.thumb)?.thumb || null,
    duration: project.clips.reduce((a, c) => Math.max(a, c.start + c.duration), 0),
    data: JSON.stringify(data),
  };
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const t = db.transaction('projects', 'readwrite');
    t.objectStore('projects').put(rec);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  return rec;
}

export async function listProjects() {
  const db = await openDB();
  const list = await req2p(db.transaction('projects', 'readonly').objectStore('projects').getAll());
  return (list || []).sort((a, b) => b.updatedAt - a.updatedAt).map(({ data, ...rest }) => rest);
}

export async function loadProjectRecord(id) {
  const db = await openDB();
  const rec = await req2p(db.transaction('projects', 'readonly').objectStore('projects').get(id));
  if (!rec) return null;
  return { ...rec, project: JSON.parse(rec.data) };
}

export async function deleteProjectRecord(id) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const t = db.transaction(['projects', 'blobs'], 'readwrite');
    t.objectStore('projects').delete(id);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  // 素材 blob 以 mediaId 为 key，工程删除时不强制清理（可能被其它工程引用）
}

export async function putBlob(mediaId, blob) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const t = db.transaction('blobs', 'readwrite');
    t.objectStore('blobs').put(blob, mediaId);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

export async function getBlob(mediaId) {
  const db = await openDB();
  return req2p(db.transaction('blobs', 'readonly').objectStore('blobs').get(mediaId));
}

export async function deleteBlob(mediaId) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const t = db.transaction('blobs', 'readwrite');
    t.objectStore('blobs').delete(mediaId);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

export async function kvGet(key, fallback = null) {
  try {
    const db = await openDB();
    const v = await req2p(db.transaction('kv', 'readonly').objectStore('kv').get(key));
    return v === undefined ? fallback : v;
  } catch { return fallback; }
}

export async function kvSet(key, value) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const t = db.transaction('kv', 'readwrite');
      t.objectStore('kv').put(value, key);
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
    });
  } catch { /* 忽略 */ }
}

/* ------------------------------------------------------- 恢复 / 自动保存 ---- */

const AUTOSAVE_KEY = 'autosave';

/** 保存会话快照，用于崩溃/关闭后恢复 */
export async function saveAutosave(project) {
  const data = JSON.stringify(stripProject(project));
  await kvSet(AUTOSAVE_KEY, { at: Date.now(), id: project.id, name: project.name, data });
}

export async function loadAutosave() {
  const v = await kvGet(AUTOSAVE_KEY, null);
  if (!v || !v.data) return null;
  try {
    return { at: v.at, project: JSON.parse(v.data) };
  } catch { return null; }
}

export async function clearAutosave() { await kvSet(AUTOSAVE_KEY, null); }

/** 载入时把 IndexedDB 里的素材 blob 还原成可播放 URL */
export async function rehydrateMedia(pool) {
  const p = pool.project;
  const missing = [];
  for (const item of p.media) {
    if (item.url && !item.url.startsWith('blob:')) continue;
    const blob = await getBlob(item.id);
    if (!blob) { item.missing = true; missing.push(item); continue; }
    pool.blobs.set(item.id, blob);
    item.url = URL.createObjectURL(blob);
    item.missing = false;
    if (!item.size) item.size = blob.size;
  }
  pool.hydrate();
  return { missing };
}

export function projectToJSON(project) {
  return JSON.stringify({ format: 'dreikantercut', version: 1, project: stripProject(project) }, null, 2);
}

export function projectFromJSON(text) {
  const raw = JSON.parse(text);
  if (raw && raw.format === 'dreikantercut' && raw.project) return raw.project;
  if (raw && raw.clips && raw.tracks) return raw;
  throw new Error('不是有效的 DreikanterCut 工程文件');
}
