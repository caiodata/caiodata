/* Armazenamento: IndexedDB no aparelho + nuvem do Claude (db + assets) quando o app roda como artefato.
   A nuvem guarda os dados por pessoa (data/users/<id>/...), sincronizando biblioteca, progresso,
   ajustes e métricas entre celular e computador. Os PDFs vão para o armazenamento de arquivos do artefato. */

const DB_NAME = 'folha';
let idb = null;
const mem = { books: new Map(), files: new Map(), texts: new Map(), kv: new Map(), notes: new Map() };

function openIdb() {
  return new Promise((res) => {
    try {
      const r = indexedDB.open(DB_NAME, 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of ['books', 'files', 'texts', 'kv', 'notes']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch (e) { res(null); }
  });
}
function tx(store, mode, fn) {
  if (!idb) {
    const m = mem[store];
    return Promise.resolve(fn({ get: (k) => m.get(k), put: (v, k) => m.set(k, v), delete: (k) => m.delete(k), all: () => [...m.values()] }, true));
  }
  return new Promise((res, rej) => {
    const t = idb.transaction(store, mode), s = t.objectStore(store);
    let out;
    const wrap = (req) => new Promise((r2, j2) => { req.onsuccess = () => r2(req.result); req.onerror = () => j2(req.error); });
    Promise.resolve(fn({ get: (k) => wrap(s.get(k)), put: (v, k) => wrap(s.put(v, k)), delete: (k) => wrap(s.delete(k)), all: () => wrap(s.getAll()) }))
      .then((v) => { out = v; }, rej);
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
  });
}

export const local = {
  get: (store, k) => tx(store, 'readonly', (s) => s.get(k)),
  put: (store, k, v) => tx(store, 'readwrite', (s) => s.put(v, k)),
  del: (store, k) => tx(store, 'readwrite', (s) => s.delete(k)),
  all: (store) => tx(store, 'readonly', (s) => s.all()),
};

/* ---------------- nuvem ---------------- */
let cloud = null; // {db, assets, uid}
const writeChains = new Map();
function serial(key, fn) { // uma escrita por documento por vez
  const prev = writeChains.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  writeChains.set(key, next);
  return next;
}
const timers = new Map();
function debounce(key, ms, fn) {
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => { timers.delete(key); fn(); }, ms));
}

async function initCloud() {
  const c = window.claude;
  if (!c || typeof c.use !== 'function') return null;
  try {
    const [db, user] = await Promise.all([c.use('db'), c.use('user')]);
    if (!db || !user) return null;
    const uid = await user.id();
    if (!uid) return null;
    let assets = null;
    try { assets = await c.use('assets'); } catch (e) {}
    return { db, assets, uid };
  } catch (e) { return null; }
}
const userDoc = (name) => cloud.db.doc(`data/users/${cloud.uid}/${name}`);
const bookCol = () => cloud.db.doc(`data/users/${cloud.uid}/profile`).collection('books');
const notesCol = () => cloud.db.doc(`data/users/${cloud.uid}/profile`).collection('notes');
function mergeNotes(a = [], b = []) {
  const m = new Map();
  for (const n of [...a, ...b]) { const o = m.get(n.id); if (!o || (n.at || 0) > (o.at || 0)) m.set(n.id, n); }
  return [...m.values()].sort((x, y) => (x.page - y.page) || (x.para - y.para) || (x.chunk - y.chunk));
}

/* ---------------- API ---------------- */
export const store = {
  books: new Map(),
  stats: { days: {} },
  settings: {},
  cloudOn: false,
  canUpload: false,
  onChange: null,

  async init() {
    idb = await openIdb();
    for (const b of (await local.all('books')) || []) this.books.set(b.id, b);
    this.stats = (await local.get('kv', 'stats')) || { days: {} };
    try { this.settings = JSON.parse(localStorage.getItem('folha.settings') || '{}'); } catch (e) { this.settings = (await local.get('kv', 'settings')) || {}; }
    // a nuvem chega depois; a página já funciona sem ela
    initCloud().then((c) => this._attachCloud(c));
  },

  async _attachCloud(c) {
    this.cloudChecked = true;
    if (!c) { this.onChange && this.onChange('cloud'); return; }
    cloud = c; this.cloudOn = true; this.canUpload = !!c.assets;
    try {
      const snap = await bookCol().get();
      const seen = new Set();
      for (const d of snap.docs) {
        const rb = d.data(); if (!rb || !rb.id) continue;
        seen.add(rb.id);
        const lb = this.books.get(rb.id);
        if (!lb || (rb.updatedAt || 0) > (lb.updatedAt || 0)) {
          const merged = { ...lb, ...rb };
          if (lb && lb.progress && rb.progress && (lb.progress.at || 0) > (rb.progress.at || 0)) merged.progress = lb.progress;
          this.books.set(rb.id, merged); await local.put('books', rb.id, merged);
        } else if ((lb.updatedAt || 0) > (rb.updatedAt || 0)) this._pushBook(lb);
      }
      const se = await userDoc('settings').get();
      if (se.exists) { this.settings = { ...this.settings, ...se.data() }; this._saveSettingsLocal(); }
      const gone = new Set(this.settings.deletedIds || []);
      for (const lb of [...this.books.values()]) {
        if (gone.has(lb.id)) { this.books.delete(lb.id); local.del('books', lb.id); local.del('files', lb.id); continue; }
        if (!seen.has(lb.id)) this._pushBook(lb, true);
      }
      try {
        const ns = await notesCol().get();
        for (const d of ns.docs) {
          const body = d.data(); if (!body) continue;
          const loc = (await local.get('notes', d.id)) || [];
          const merged = mergeNotes(loc, body.items || []);
          await local.put('notes', d.id, merged);
          if (merged.length !== (body.items || []).length) this._pushNotes(d.id, merged);
        }
      } catch (e) { console.warn('notas', e); }
      const st = await userDoc('stats').get();
      if (st.exists) { this.stats = mergeStats(this.stats, st.data()); await local.put('kv', 'stats', this.stats); }
    } catch (e) { console.warn('nuvem', e); }
    this.onChange && this.onChange('cloud');
    // mudanças feitas em outro aparelho chegam ao vivo
    try {
      bookCol().onSnapshot((snap) => {
        let changed = false;
        for (const ch of snap.docChanges()) {
          const rb = ch.doc.data(); if (!rb || !rb.id) continue;
          if (ch.type === 'removed') { if (this.books.has(rb.id)) { this.books.delete(rb.id); local.del('books', rb.id); changed = true; } continue; }
          const lb = this.books.get(rb.id);
          if (!lb || (rb.updatedAt || 0) > (lb.updatedAt || 0)) { this.books.set(rb.id, { ...lb, ...rb }); local.put('books', rb.id, this.books.get(rb.id)); changed = true; }
        }
        if (changed && this.onChange) this.onChange('books');
      }, () => {});
    } catch (e) {}
  },

  _pushBook(b, now) {
    if (!cloud) return;
    const doc = { ...b }; delete doc.localOnly;
    const go = () => serial('book:' + b.id, () => bookCol().doc(b.id).set(JSON.parse(JSON.stringify(doc))).catch((e) => console.warn('sync livro', e)));
    if (now) go(); else debounce('book:' + b.id, 2500, go);
  },

  async saveBook(b, { soon } = {}) {
    b.updatedAt = Date.now();
    this.books.set(b.id, b);
    await local.put('books', b.id, b);
    this._pushBook(b, !soon);
  },

  async deleteBook(id) {
    const b = this.books.get(id);
    this.books.delete(id);
    await local.del('books', id); await local.del('files', id); await local.del('texts', id); await local.del('notes', id);
    this.saveSettings({ deletedIds: [...(this.settings.deletedIds || []), id].slice(-500) });
    if (cloud) {
      serial('book:' + id, () => bookCol().doc(id).delete().catch(() => {}));
      if (b && b.assetId && cloud.assets) cloud.assets.delete(b.assetId).catch(() => {});
      if (b && b.pageAssets && cloud.assets) for (const pid of b.pageAssets) if (pid) cloud.assets.delete(pid).catch(() => {});
    }
  },

  /* arquivos de quadrinhos: o original fica no aparelho; na nuvem vão as páginas como imagens */
  putLocalFile(id, blob) { return local.put('files', id, blob); },
  getLocalFile(id) { return local.get('files', id); },
  get canUploadAssets() { return !!(cloud && cloud.assets); },
  async uploadAsset(blob, type) { if (!cloud || !cloud.assets) throw Object.assign(new Error('sem nuvem'), { code: 'no_cloud' }); return (await cloud.assets.upload(blob, { type })).id; },

  async putFile(b, blob) {
    await local.put('files', b.id, blob);
    if (b.format === 'images') return 'local:images'; // CBR/CBZ como livro: fica neste aparelho
    if (cloud && cloud.assets && blob.size <= 20 * 1024 * 1024) {
      try {
        const r = await cloud.assets.upload(blob, { type: blob.type === 'application/json' ? 'application/json' : 'application/pdf' });
        b.assetId = r.id;
        await this.saveBook(b);
        return 'cloud';
      } catch (e) { console.warn('upload', e); return 'local:' + (e && e.code || 'erro'); }
    }
    return blob.size > 20 * 1024 * 1024 ? 'local:too_large' : 'local';
  },

  async getFile(b) {
    const f = await local.get('files', b.id);
    if (f) return f;
    if (b.assetId) {
      const r = await fetch('/_blob/' + b.assetId);
      if (!r.ok) throw new Error('Arquivo não encontrado na nuvem');
      const blob = await r.blob();
      local.put('files', b.id, blob).catch(() => {});
      return blob;
    }
    return null;
  },

  /* anotações por livro: destaques, notas, citações e marcadores (itens com del:true são exclusões) */
  async getNotes(bookId) { return ((await local.get('notes', bookId)) || []); },
  async saveNotes(bookId, items) {
    await local.put('notes', bookId, items);
    this._pushNotes(bookId, items);
    this.onChange && this.onChange('notes');
  },
  _pushNotes(bookId, items) {
    if (!cloud) return;
    debounce('notes:' + bookId, 1500, () => serial('notes:' + bookId, async () => {
      try {
        const cur = await notesCol().doc(bookId).get();
        const merged = mergeNotes(cur.exists ? cur.data().items : [], items);
        await notesCol().doc(bookId).set({ items: JSON.parse(JSON.stringify(merged)) });
      } catch (e) { console.warn('sync notas', e); }
    }));
  },
  async allNotes() {
    const out = {};
    for (const b of this.books.values()) { const n = (await this.getNotes(b.id)).filter((x) => !x.del); if (n.length) out[b.id] = n; }
    return out;
  },

  getText: (id) => local.get('texts', id),
  putText: (id, v) => local.put('texts', id, v).catch(() => {}),

  saveSettings(patch) {
    Object.assign(this.settings, patch);
    this._saveSettingsLocal();
    if (cloud) debounce('settings', 1500, () => serial('settings', () => userDoc('settings').set(JSON.parse(JSON.stringify(this.settings))).catch(() => {})));
  },
  _saveSettingsLocal() {
    try { localStorage.setItem('folha.settings', JSON.stringify(this.settings)); } catch (e) { local.put('kv', 'settings', this.settings); }
  },

  /* métricas: days[YYYY-MM-DD].b[bookId] = {l: segundos ouvidos, r: segundos lendo, p: [páginas]} */
  addListen(bookId, secs) { const d = dayRec(this.stats, bookId); d.l = Math.round(((d.l || 0) + secs) * 10) / 10; this._hour(); this._statsDirty(); },
  addRead(bookId, secs) { const d = dayRec(this.stats, bookId); d.r = Math.round(((d.r || 0) + secs) * 10) / 10; this._hour(); this._statsDirty(); },
  _hour() { const h = new Date().getHours(); const day = this.stats.days[dayKey()]; day.h = day.h || {}; day.h[h] = (day.h[h] || 0) + 1; },
  addPomodoro() { const k = dayKey(); const day = this.stats.days[k] = this.stats.days[k] || { b: {} }; day.pomo = (day.pomo || 0) + 1; this._statsDirty(); },
  addPage(bookId, page) {
    const d = dayRec(this.stats, bookId); d.p = d.p || [];
    if (!d.p.includes(page)) { d.p.push(page); this._statsDirty(); return true; }
    return false;
  },
  _statsDirty() {
    debounce('statsLocal', 800, () => local.put('kv', 'stats', this.stats));
    if (cloud) debounce('stats', 8000, () => this.flushStats());
  },
  flushStats() {
    if (!cloud) return Promise.resolve();
    pruneStats(this.stats);
    return serial('stats', async () => {
      try {
        const st = await userDoc('stats').get();
        if (st.exists) this.stats = mergeStats(this.stats, st.data());
        await userDoc('stats').set(JSON.parse(JSON.stringify(this.stats)));
      } catch (e) { console.warn('sync métricas', e); }
    });
  },
};

export function dayKey(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function dayRec(stats, bookId) {
  const k = dayKey();
  const day = stats.days[k] = stats.days[k] || { b: {} };
  return day.b[bookId] = day.b[bookId] || {};
}
function mergeStats(a, b) {
  const out = { days: {} };
  for (const src of [a, b]) {
    for (const [k, day] of Object.entries((src && src.days) || {})) {
      const o = out.days[k] = out.days[k] || { b: {} };
      if (day.pomo) o.pomo = Math.max(o.pomo || 0, day.pomo);
      if (day.h) { o.h = o.h || {}; for (const [h, v] of Object.entries(day.h)) o.h[h] = Math.max(o.h[h] || 0, v); }
      for (const [id, r] of Object.entries(day.b || {})) {
        const t = o.b[id] = o.b[id] || {};
        t.l = Math.max(t.l || 0, r.l || 0);
        t.r = Math.max(t.r || 0, r.r || 0);
        t.p = [...new Set([...(t.p || []), ...(r.p || [])])];
      }
    }
  }
  return out;
}
function pruneStats(stats) {
  // mantém ~400 dias e limita páginas guardadas por dia para caber num documento
  const keys = Object.keys(stats.days).sort();
  while (keys.length > 400) delete stats.days[keys.shift()];
  for (const day of Object.values(stats.days)) for (const r of Object.values(day.b)) if (r.p && r.p.length > 600) r.p = r.p.slice(-600);
}
