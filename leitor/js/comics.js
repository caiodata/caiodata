/* Quadrinhos: estante própria e leitor de imagens (CBZ, CBR, CB7, CBT, ZIP de imagens, PDF como HQ e imagens soltas).
   Leitura página a página com arraste animado, página dupla, rolagem vertical (webtoon), sentido mangá,
   zoom por pinça / duplo toque, miniaturas e progresso sincronizado. */
import { store } from './store.js';
import { $, $$, esc, uid, toast, modal, attachPinch } from './ui.js';
import { openPdf, renderPage } from './pdftext.js';
import { wake } from './wake.js';

const IMG = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' };
const extOf = (n) => (n.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
export const isComicArchiveName = (name) => /\.(cbz|cbr|cb7|cbt)$/i.test(name);
export const isImageName = (name) => IMG.test(name);
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ======================= arquivos ======================= */
const readSlice = (blob, a, b) => blob.slice(a, b).arrayBuffer();

/** ZIP/CBZ lido direto do Blob (sem carregar o arquivo inteiro na memória). */
class ZipComic {
  constructor(blob) { this.blob = blob; }
  async init() {
    const blob = this.blob, size = blob.size;
    const tailStart = Math.max(0, size - 65557);
    const tail = new DataView(await readSlice(blob, tailStart, size));
    let e = tail.byteLength - 22;
    while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Arquivo CBZ/ZIP inválido ou corrompido.');
    let count = tail.getUint16(e + 10, true), cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true);
    if (cdOff === 0xffffffff || count === 0xffff) { // ZIP64
      const loc = e - 20;
      if (loc >= 0 && tail.getUint32(loc, true) === 0x07064b50) {
        const z64off = Number(tail.getBigUint64(loc + 8, true));
        const z = new DataView(await readSlice(blob, z64off, z64off + 56));
        count = Number(z.getBigUint64(32, true)); cdSize = Number(z.getBigUint64(40, true)); cdOff = Number(z.getBigUint64(48, true));
      }
    }
    const cd = new DataView(await readSlice(blob, cdOff, cdOff + cdSize)), u8 = new Uint8Array(cd.buffer);
    const utf8 = new TextDecoder('utf-8'), latin = new TextDecoder('latin1');
    const entries = [];
    for (let p = 0, i = 0; i < count && p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50; i++) {
      const flags = cd.getUint16(p + 8, true), method = cd.getUint16(p + 10, true);
      let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true);
      const nlen = cd.getUint16(p + 28, true), xlen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true);
      let lho = cd.getUint32(p + 42, true);
      const raw = u8.subarray(p + 46, p + 46 + nlen);
      let name; try { name = (flags & 0x800 ? utf8 : new TextDecoder('utf-8', { fatal: true })).decode(raw); } catch (x) { name = latin.decode(raw); }
      // campos ZIP64 no "extra"
      let x = p + 46 + nlen; const xe = x + xlen;
      while (x + 4 <= xe) {
        const id = cd.getUint16(x, true), sz = cd.getUint16(x + 2, true); let q = x + 4;
        if (id === 1) {
          if (usize === 0xffffffff) { usize = Number(cd.getBigUint64(q, true)); q += 8; }
          if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(q, true)); q += 8; }
          if (lho === 0xffffffff) { lho = Number(cd.getBigUint64(q, true)); }
        }
        x += 4 + sz;
      }
      entries.push({ name, method, csize, usize, lho, enc: !!(flags & 1) });
      p += 46 + nlen + xlen + clen;
    }
    this.entries = entries;
    const ok = (n) => IMG.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n);
    this.pages = entries.filter((x) => ok(x.name) && x.usize !== 0).sort((a, b) => natural(a.name, b.name));
    if (this.pages.some((x) => x.enc)) throw new Error('Este arquivo é protegido por senha.');
    this.n = this.pages.length;
    this.info = await this.comicInfo();
    return this;
  }
  async read(entry) {
    const lh = new DataView(await readSlice(this.blob, entry.lho, entry.lho + 30));
    const start = entry.lho + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    const data = this.blob.slice(start, start + entry.csize);
    if (entry.method === 0) return data;
    if (entry.method !== 8) throw new Error('Compressão de imagem não suportada neste arquivo.');
    if (typeof DecompressionStream === 'undefined') throw new Error('Atualize o navegador para abrir este arquivo.');
    return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  }
  async page(i) { const e = this.pages[i]; const b = await this.read(e); return new Blob([b], { type: MIME[extOf(e.name)] || 'image/jpeg' }); }
  async comicInfo() {
    const e = this.entries.find((x) => /(^|\/)comicinfo\.xml$/i.test(x.name));
    if (!e) return null;
    try { return parseComicInfo(await (await this.read(e)).text(), this); } catch (x) { return null; }
  }
}

/** TAR/CBT. */
class TarComic {
  constructor(blob) { this.blob = blob; }
  async init() {
    const files = []; let off = 0; const td = new TextDecoder();
    while (off + 512 <= this.blob.size) {
      const h = new Uint8Array(await readSlice(this.blob, off, off + 512));
      if (h.every((b) => b === 0)) break;
      const str = (a, b) => td.decode(h.subarray(a, b)).replace(/\0.*$/s, '');
      let name = str(0, 100); const prefix = str(345, 500); if (prefix && str(257, 262) === 'ustar') name = prefix + '/' + name;
      const size = parseInt(str(124, 136).trim() || '0', 8) || 0, type = String.fromCharCode(h[156] || 48);
      if (type === '0' || type === '\0') files.push({ name, off: off + 512, size });
      off += 512 + Math.ceil(size / 512) * 512;
    }
    this.entries = files;
    this.pages = files.filter((f) => IMG.test(f.name) && !/(^|\/)(__MACOSX|\.)/.test(f.name) && f.size).sort((a, b) => natural(a.name, b.name));
    this.n = this.pages.length;
    const ci = files.find((f) => /(^|\/)comicinfo\.xml$/i.test(f.name));
    this.info = ci ? parseComicInfo(await this.blob.slice(ci.off, ci.off + ci.size).text(), this) : null;
    return this;
  }
  async page(i) { const e = this.pages[i]; return new Blob([this.blob.slice(e.off, e.off + e.size)], { type: MIME[extOf(e.name)] || 'image/jpeg' }); }
}

/** PDF tratado como HQ: cada página vira uma imagem. */
class PdfComic {
  constructor(blob) { this.blob = blob; }
  async init() { this.pdf = await openPdf(await this.blob.arrayBuffer()); this.n = this.pdf.numPages; this.info = null; return this; }
  async page(i) {
    const w = Math.min(2200, Math.round(Math.max(screen.width, screen.height) * Math.min(devicePixelRatio || 1, 2)));
    const c = document.createElement('canvas');
    await renderPage(this.pdf, i + 1, c, w / Math.min(devicePixelRatio || 1, 2.5));
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
  }
  destroy() { this.pdf?.destroy(); }
}

/** HQ salva na nuvem como páginas soltas (aberta em outro aparelho). */
class CloudComic {
  constructor(ids) { this.ids = ids; this.n = ids.length; this.info = null; }
  async init() { return this; }
  async page(i) { const r = await fetch('/_blob/' + this.ids[i]); if (!r.ok) throw new Error('Página não encontrada na nuvem'); return r.blob(); }
}

function sniff(head) {
  if (head[0] === 0x50 && head[1] === 0x4b) return 'zip';
  if (head[0] === 0x52 && head[1] === 0x61 && head[2] === 0x72 && head[3] === 0x21) return 'rar';
  if (head[0] === 0x37 && head[1] === 0x7a && head[2] === 0xbc && head[3] === 0xaf) return '7z';
  if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return 'pdf';
  if (head.length >= 262 && String.fromCharCode(...head.subarray(257, 262)) === 'ustar') return 'tar';
  return '';
}
async function blobKind(blob, nameHint = '') {
  const head = new Uint8Array(await readSlice(blob, 0, Math.min(blob.size, 512)));
  return sniff(head) || (/\.cbt$|\.tar$/i.test(nameHint) ? 'tar' : '');
}

/* ---- CBR (RAR 4 e 5) e CB7 (7-Zip): abertos com libarchive.js (WebAssembly, licença MIT) ---- */
let libarchive = null;
async function getLibarchive() {
  if (!libarchive) {
    libarchive = import('../vendor/libarchive/libarchive.js').then((m) => {
      m.Archive.init({ workerUrl: new URL('../vendor/libarchive/worker-bundle.js', import.meta.url).href });
      return m.Archive;
    }).catch((e) => { libarchive = null; throw e; });
  }
  return libarchive;
}
/** Extrai as imagens (e o ComicInfo.xml) de um RAR/7z e monta um CBZ, que o leitor abre direto do disco. */
async function rarToZip(blob, kind) {
  const Archive = await getLibarchive();
  let arc;
  try { arc = await Archive.open(blob instanceof File ? blob : new File([blob], 'hq.' + (kind === 'rar' ? 'cbr' : 'cb7'))); }
  catch (e) { throw new Error('Não foi possível ler este arquivo ' + (kind === 'rar' ? 'CBR' : 'CB7') + '. Ele pode estar corrompido.'); }
  try {
    if (await arc.hasEncryptedData().catch(() => false)) throw new Error('Este arquivo está protegido por senha.');
    let tree;
    try { tree = await arc.extractFiles(); }
    catch (e) {
      const m = String(e && (e.message || e));
      throw new Error(/memory|alloc|range/i.test(m) ? 'O arquivo é grande demais para abrir neste aparelho. Tente no computador ou converta para CBZ.' : 'Não foi possível extrair as páginas (' + (m.slice(0, 80) || 'erro') + ').');
    }
    const out = [];
    const walk = (node, path) => {
      for (const [k, v] of Object.entries(node || {})) {
        if (v instanceof Blob) out.push({ path: path + k, file: v });
        else if (v && typeof v === 'object') walk(v, path + k + '/');
      }
    };
    walk(tree, '');
    const label = kind === 'rar' ? 'CBR' : 'CB7';
    if (!out.length) throw new Error(`Não foi possível ler este ${label}: ele pode estar corrompido, incompleto ou protegido por senha.`);
    const keep = out.filter((f) => !/(^|\/)(__MACOSX|\.)/.test(f.path) && (IMG.test(f.path) || /(^|\/)comicinfo\.xml$/i.test(f.path)))
      .sort((a, b) => natural(a.path, b.path));
    if (!keep.some((f) => IMG.test(f.path))) throw new Error('Não há imagens de páginas neste arquivo.');
    return zipStore(keep.map((f) => ({ name: f.path, arrayBuffer: () => f.file.arrayBuffer() })));
  } finally { try { arc.close && await arc.close(); } catch (e) {} }
}

async function openArchiveBlob(blob, nameHint = '') {
  const kind = await blobKind(blob, nameHint);
  if (kind === 'rar' || kind === '7z') throw new Error('Este arquivo precisa ser convertido antes de abrir. Adicione-o de novo.');
  if (kind === 'zip') return new ZipComic(blob).init();
  if (kind === 'tar') return new TarComic(blob).init();
  if (kind === 'pdf') return new PdfComic(blob).init();
  throw new Error('Formato de quadrinho não reconhecido. Use CBZ, CBT, ZIP de imagens, PDF ou imagens.');
}

function parseComicInfo(text, arch) {
  const d = new DOMParser().parseFromString(text, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) return null;
  const g = (t) => d.getElementsByTagName(t)[0]?.textContent.trim() || '';
  const cover = [...d.getElementsByTagName('Page')].find((p) => p.getAttribute('Type') === 'FrontCover');
  return {
    title: g('Title'), series: g('Series'), number: g('Number'), volume: g('Volume'), year: g('Year'),
    writer: g('Writer'), artist: g('Penciller') || g('Artist'), summary: g('Summary'),
    rtl: /YesAndRightToLeft/i.test(g('Manga')), manga: /^Yes/i.test(g('Manga')),
    coverIndex: cover ? Math.min((arch.n || 1) - 1, +cover.getAttribute('Image') || 0) : 0,
  };
}

/* ---- ZIP sem compressão (para juntar imagens soltas numa HQ) ---- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
async function zipStore(files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const f of files) {
    const data = new Uint8Array(await f.arrayBuffer()), name = enc.encode(f.name), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x800, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x800, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, name);
    off += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, p) => n + (p.byteLength ?? p.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

async function coverFrom(blob) {
  const bmp = await createImageBitmap(blob);
  const W = 300, H = 450, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, W, H);
  const s = Math.max(W / bmp.width, H / bmp.height), w = bmp.width * s, h = bmp.height * s;
  // páginas duplas (capa + contracapa): usa a metade direita, que é a capa
  const wide = bmp.width / bmp.height > 1.15;
  g.drawImage(bmp, wide ? W - w : (W - w) / 2, 0, w, h);
  bmp.close && bmp.close();
  return c.toDataURL('image/jpeg', 0.78);
}

/* ---- usado pelo leitor de livros (CBR/CBZ/CB7/CBT adicionados na Biblioteca) ---- */
/** Devolve o arquivo pronto para guardar: RAR/7z viram CBZ; ZIP e TAR ficam como estão. */
export async function comicArchiveToStored(blob, name, onStage) {
  const kind = await blobKind(blob, name);
  if (kind === 'rar' || kind === '7z') { onStage && onStage(); return { blob: await rarToZip(blob, kind), kind: 'zip' }; }
  if (kind === 'zip' || kind === 'tar') return { blob: blob instanceof File ? new Blob([blob], { type: 'application/zip' }) : blob, kind };
  throw new Error('Formato não reconhecido. Use CBR, CBZ, CB7 ou CBT.');
}
/** Abre um CBZ/CBT guardado como arquivo de páginas-imagem ({n, info, page(i) → Blob, destroy}). */
export async function openImagePages(blob) {
  const arch = await openArchiveBlob(blob, '');
  if (!arch.n) throw new Error('Não há imagens de páginas neste arquivo.');
  return arch;
}
export { coverFrom as comicCover };

/* ======================= importação ======================= */
/** Importa uma lista de arquivos de quadrinhos. Imagens soltas viram uma HQ só. Devolve quantas entraram. */
export async function importComics(files, { onProgress } = {}) {
  const images = files.filter((f) => IMG.test(f.name)).sort((a, b) => natural(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));
  const others = files.filter((f) => !IMG.test(f.name));
  let added = 0;
  const jobs = others.map((f, i) => ({ name: f.name, run: () => importOne(f, f.name, undefined, (t) => onProgress && onProgress(i, others.length + (images.length ? 1 : 0), t)) }));
  if (images.length) {
    const folder = (images[0].webkitRelativePath || '').split('/').slice(-2, -1)[0];
    const title = folder || images[0].name.replace(/[-_ ]*\d+\.[a-z0-9]+$/i, '').replace(/\.[a-z0-9]+$/i, '') || 'Quadrinho';
    jobs.push({ name: `${images.length} imagens`, run: async () => importOne(await zipStore(images), title + '.cbz', title) });
  }
  for (const [i, j] of jobs.entries()) {
    onProgress && onProgress(i, jobs.length, j.name);
    try { await j.run(); added++; }
    catch (e) { console.warn(e); toast(`Não foi possível abrir ${j.name}: ${e.message || 'erro'}`, 7000); }
  }
  return added;
}

async function importOne(blob, name, forcedTitle, onStage) {
  // CBR/CB7: converte uma vez para CBZ (sem recompressão das imagens) e guarda o CBZ
  const kind = await blobKind(blob, name);
  if (kind === 'rar' || kind === '7z') { onStage && onStage('Convertendo ' + name); blob = await rarToZip(blob, kind); }
  const arch = await openArchiveBlob(blob, name);
  try {
    if (!arch.n) throw new Error('Não há imagens de páginas neste arquivo.');
    const info = arch.info || {};
    const base = forcedTitle || name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim();
    const cover = await coverFrom(await arch.page(info.coverIndex || 0)).catch(() => null);
    const series = info.series || '';
    const title = info.title && series ? info.title : (series ? series + (info.number ? ' #' + info.number : '') : base);
    const rec = {
      id: uid(), kind: 'comic', title: title.slice(0, 200), series: series.slice(0, 120), number: info.number || '',
      author: [info.writer, info.artist].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' e ').slice(0, 120),
      summary: (info.summary || '').slice(0, 1500), pages: arch.n, cover, size: blob.size,
      format: arch instanceof PdfComic ? 'pdf' : arch instanceof TarComic ? 'cbt' : 'cbz', srcType: extOf(name) || 'cbz',
      rtl: !!info.rtl, manga: !!info.manga, addedAt: Date.now(), lastOpenedAt: 0,
      progress: { page: 1, at: 0 }, fav: false, finished: false, hasText: false,
    };
    await store.saveBook(rec);
    await store.putLocalFile(rec.id, blob instanceof File ? new Blob([blob], { type: blob.type || 'application/octet-stream' }) : blob);
    cloudSync(rec, arch).catch(() => {});
    return rec;
  } finally { if (arch.destroy && !(arch instanceof PdfComic)) arch.destroy(); }
}

/* ======================= nuvem ======================= */
const UPLOADABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
async function toJpeg(blob, maxSide = 3000) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.88));
}
const syncing = new Set();
/** Envia as páginas como imagens para a nuvem do Claude, para abrir a HQ em outro aparelho. Em segundo plano. */
export async function cloudSync(rec, archIn) {
  if (!store.canUploadAssets || syncing.has(rec.id) || rec.cloudDone || rec.cloudFailed) return;
  syncing.add(rec.id);
  let arch = archIn;
  try {
    if (rec.format === 'pdf') {
      const blob = await store.getLocalFile(rec.id);
      if (!blob || blob.size > 20 * 1024 * 1024) { rec.cloudFailed = 'too_large'; await store.saveBook(rec, { soon: true }); return; }
      rec.assetId = await store.uploadAsset(new Blob([blob], { type: 'application/pdf' }), 'application/pdf');
      rec.cloudDone = true; await store.saveBook(rec); return;
    }
    if (!arch) { const blob = await store.getLocalFile(rec.id); if (!blob) return; arch = await openArchiveBlob(blob, '.' + rec.format); }
    const ids = Array.isArray(rec.pageAssets) ? rec.pageAssets.slice() : [];
    for (let i = ids.length; i < arch.n; i++) {
      if (!store.books.has(rec.id)) return; // excluída no meio do envio
      let b = await arch.page(i);
      if (!UPLOADABLE.has(b.type) || b.size > 19 * 1024 * 1024) b = await toJpeg(b);
      ids.push(await store.uploadAsset(b, b.type));
      if (i % 8 === 7 || i === arch.n - 1) { rec.pageAssets = ids.slice(); await store.saveBook(rec, { soon: true }); }
    }
    rec.pageAssets = ids; rec.cloudDone = true; await store.saveBook(rec);
  } catch (e) {
    console.warn('envio da HQ', e);
    if (e && /quota|too_large|unsupported/.test(e.code || '')) { rec.cloudFailed = e.code; await store.saveBook(rec, { soon: true }); }
  } finally { syncing.delete(rec.id); }
}
/** Retoma envios interrompidos (chamado ao abrir o app). */
export function resumeCloud() {
  if (!store.canUploadAssets) return;
  for (const r of store.books.values()) if (r.kind === 'comic' && !r.cloudDone && !r.cloudFailed) store.getLocalFile(r.id).then((b) => { if (b) cloudSync(r); });
}

async function openRecord(rec) {
  const blob = await store.getLocalFile(rec.id);
  if (blob) return openArchiveBlob(blob, '.' + (rec.format || 'cbz'));
  if (rec.format === 'pdf' && rec.assetId) {
    const r = await fetch('/_blob/' + rec.assetId); if (!r.ok) throw new Error('Arquivo não encontrado na nuvem.');
    const b = await r.blob(); store.putLocalFile(rec.id, b).catch(() => {}); return new PdfComic(b).init();
  }
  if (rec.cloudDone && rec.pageAssets?.length) return new CloudComic(rec.pageAssets).init();
  throw new Error(rec.pageAssets?.length ? 'Esta HQ ainda está sendo enviada para a nuvem pelo aparelho onde foi adicionada. Tente de novo daqui a pouco.' : 'O arquivo desta HQ está só no aparelho onde ela foi adicionada.');
}

/* ======================= estante ======================= */
let shelfFilter = 'all', shelfQuery = '';
const comics = () => [...store.books.values()].filter((b) => b.kind === 'comic');
const cpct = (c) => c.finished ? 100 : c.pages ? Math.round(((c.progress?.page || 1) - 1) / Math.max(1, c.pages - 1) * 100) : 0;
const status = (c) => c.finished ? 'done' : (c.progress?.page || 1) > 1 ? 'reading' : 'unread';
const label = (c) => c.series && c.number && !c.title.includes('#') ? `${c.title}` : c.title;

export function renderShelf() {
  const all = comics();
  const s = store.settings.comicSort || 'recent';
  $('#hqSort').value = s;
  let list = all.filter((c) => {
    if (shelfQuery && !`${c.title} ${c.series} ${c.author}`.toLowerCase().includes(shelfQuery)) return false;
    if (shelfFilter === 'manga') return c.rtl || c.manga;
    if (shelfFilter === 'fav') return c.fav;
    if (shelfFilter !== 'all') return status(c) === shelfFilter;
    return true;
  });
  const by = {
    recent: (a, b) => (b.lastOpenedAt || b.addedAt || 0) - (a.lastOpenedAt || a.addedAt || 0),
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
    title: (a, b) => natural(a.title, b.title),
    series: (a, b) => natural(a.series || a.title, b.series || b.title) || natural(String(a.number || ''), String(b.number || '')) || natural(a.title, b.title),
    progress: (a, b) => cpct(b) - cpct(a),
  }[s] || (() => 0);
  list.sort(by);
  const pages = all.reduce((n, c) => n + (c.pages || 0), 0);
  $('#hqSummary').textContent = all.length ? `${all.length} ${all.length === 1 ? 'quadrinho' : 'quadrinhos'} · ${pages.toLocaleString('pt-BR')} páginas` : 'Suas HQs, mangás e webtoons, separados dos livros.';
  $('#hqEmpty').hidden = all.length > 0;
  $('#hqTools').hidden = all.length === 0;

  const cont = all.filter((c) => !c.finished && c.lastOpenedAt).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0];
  $('#hqContinue').innerHTML = cont && !shelfQuery && shelfFilter === 'all' ? `
    <div class="continue glass-sheet hq-cont">
      <div class="cv">${cont.cover ? `<img src="${esc(cont.cover)}" alt="">` : ''}</div>
      <div><div class="k">Continuar lendo</div><h2>${esc(label(cont))}</h2>
        <div class="meter"><i style="width:${cpct(cont)}%"></i></div>
        <div class="k" style="margin-top:6px">Página ${cont.progress?.page || 1} de ${cont.pages}${cont.rtl ? ' · mangá' : ''}</div></div>
      <div class="acts"><a class="btn glass primary" href="#hq-${esc(cont.id)}"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg><span>Ler</span></a></div>
    </div>` : '';

  const card = (c) => `
    <div class="book hq-card" data-id="${esc(c.id)}" tabindex="0" role="button" aria-label="${esc(c.title)}">
      <div class="cover hq-cover">${c.cover ? `<img src="${esc(c.cover)}" alt="" loading="lazy">` : `<div class="fallback" style="background:#333"><span>${esc(c.title)}</span></div>`}
        ${status(c) === 'done' ? '<span class="badge glass">Lida</span>' : c.rtl ? '<span class="badge glass">Mangá</span>' : ''}
        <button class="more icon-btn glass" data-hqmenu="${esc(c.id)}" aria-label="Opções"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>
      </div>
      ${c.fav ? '<svg class="fav" viewBox="0 0 24 24"><path d="m12 17.3-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z"/></svg>' : ''}
      <div class="t">${esc(label(c))}</div>
      <div class="meter"><i style="width:${cpct(c)}%"></i></div>
      <div class="m"><span>${esc(c.series && !c.title.startsWith(c.series) ? c.series : (c.author || ''))}</span><span>${c.pages} pág.</span></div>
    </div>`;
  let html = '';
  if (s === 'series' && !shelfQuery) {
    const groups = new Map();
    for (const c of list) { const k = c.series || 'Avulsas'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
    for (const [k, items] of groups) html += `<h3 class="hq-series">${esc(k)} <span class="muted">${items.length}</span></h3><div class="grid hq-grid">${items.map(card).join('')}</div>`;
  } else html = `<div class="grid hq-grid">${list.map(card).join('')}</div>`;
  $('#hqGrid').innerHTML = list.length ? html : (all.length ? '<p class="muted">Nenhum quadrinho corresponde ao filtro.</p>' : '');
}

export function bindShelf({ afterChange }) {
  $('#hqSearch').addEventListener('input', (e) => { shelfQuery = e.target.value.trim().toLowerCase(); renderShelf(); });
  $('#hqChips').addEventListener('click', (e) => { const c = e.target.closest('[data-hqf]'); if (!c) return; shelfFilter = c.dataset.hqf; $$('#hqChips .chip').forEach((x) => x.classList.toggle('active', x === c)); renderShelf(); });
  $('#hqSort').addEventListener('change', (e) => { store.saveSettings({ comicSort: e.target.value }); renderShelf(); });
  $('#view-quadrinhos').addEventListener('click', (e) => {
    const m = e.target.closest('[data-hqmenu]'); if (m) { e.stopPropagation(); comicMenu(m.dataset.hqmenu, afterChange); return; }
    const b = e.target.closest('.hq-card'); if (b) location.hash = '#hq-' + b.dataset.id;
  });
  $('#hqGrid').addEventListener('keydown', (e) => { const b = e.target.closest('.hq-card'); if (b && (e.key === 'Enter' || e.key === ' ') && e.target === b) { e.preventDefault(); location.hash = '#hq-' + b.dataset.id; } });
}

async function comicMenu(id, afterChange) {
  const c = store.books.get(id); if (!c) return;
  const cloud = c.cloudDone ? 'salva na nuvem' : c.cloudFailed ? 'só neste aparelho' : store.canUploadAssets ? 'enviando para a nuvem…' : 'salva neste aparelho';
  const v = await modal({
    title: c.title,
    html: `<p class="muted" style="margin-top:-6px">${c.pages} páginas · ${(c.size / 1048576).toFixed(1)} MB · ${(c.srcType || c.format || '').toUpperCase()} · ${cloud}</p>
      ${c.summary ? `<p class="hq-sum">${esc(c.summary)}</p>` : ''}
      <div class="menu-list">
        <button class="btn glass" data-v="open">Ler</button>
        <button class="btn glass" data-v="edit">Editar título, série, número e autores</button>
        <button class="btn glass" data-v="rtl">${c.rtl ? 'Ler da esquerda para a direita' : 'Ler como mangá (direita para a esquerda)'}</button>
        <button class="btn glass" data-v="fav">${c.fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}</button>
        <button class="btn glass" data-v="done">${c.finished ? 'Marcar como não lida' : 'Marcar como lida'}</button>
        <button class="btn glass" data-v="reset">Recomeçar do início</button>
        <button class="btn glass danger" data-v="del">Excluir</button>
      </div>`,
    actions: [{ label: 'Fechar', value: null }],
  });
  if (v === 'open') location.hash = '#hq-' + id;
  if (v === 'rtl') { c.rtl = !c.rtl; await store.saveBook(c); }
  if (v === 'fav') { c.fav = !c.fav; await store.saveBook(c); }
  if (v === 'done') { c.finished = !c.finished; c.finishedAt = c.finished ? Date.now() : null; await store.saveBook(c); }
  if (v === 'reset') { c.progress = { page: 1, at: Date.now() }; c.finished = false; await store.saveBook(c); }
  if (v === 'edit') {
    const r = await modal({ title: 'Editar quadrinho', html: `<label for="hqT">Título</label><input type="text" id="hqT" value="${esc(c.title)}"><label for="hqS">Série</label><input type="text" id="hqS" value="${esc(c.series || '')}"><label for="hqN">Número / volume</label><input type="text" id="hqN" value="${esc(c.number || '')}"><label for="hqA">Autores</label><input type="text" id="hqA" value="${esc(c.author || '')}">`, actions: [{ label: 'Cancelar', value: null }, { label: 'Salvar', value: 'ok', primary: true }] });
    if (r === 'ok') { c.title = $('#hqT').value.trim() || c.title; c.series = $('#hqS').value.trim(); c.number = $('#hqN').value.trim(); c.author = $('#hqA').value.trim(); await store.saveBook(c); }
  }
  if (v === 'del') {
    const ok = await modal({ title: 'Excluir quadrinho?', html: `<p>“${esc(c.title)}” sai da estante${c.cloudDone || c.pageAssets ? ' e da nuvem' : ''}. As métricas já registradas continuam.</p>`, actions: [{ label: 'Cancelar', value: null }, { label: 'Excluir', value: 'ok', danger: true }] });
    if (ok === 'ok') { if (viewer.rec?.id === id) viewer.close(); await store.deleteBook(id); toast('Quadrinho excluído'); }
  }
  renderShelf(); afterChange && afterChange();
}

/* ======================= leitor ======================= */
const DEF_VIEW = { layout: 'single', fit: 'contain' };
export const viewer = {
  rec: null, arch: null, i: 0, n: 0, urls: new Map(), loading: new Map(), thumbs: new Map(), shownAt: 0, ui: true, z: { s: 1, x: 0, y: 0 },
  get active() { return !!this.rec; },
  get view() { return { ...DEF_VIEW, ...(store.settings.comicView || {}) }; },
  get rtl() { return !!this.rec?.rtl; },

  async open(id) {
    const rec = store.books.get(id);
    if (!rec || rec.kind !== 'comic') { if (!store._booting) { toast('Quadrinho não encontrado'); location.hash = '#quadrinhos'; } return; }
    document.body.style.overflow = 'hidden';
    if (this.rec && this.rec.id === id && this.arch) { this.render(); return; }
    this.close(true);
    this.rec = rec;
    $('#hqTitle').textContent = label(rec);
    $('#hqSub').textContent = [rec.series && rec.series !== rec.title ? rec.series : '', rec.author].filter(Boolean).join(' · ');
    $('#hqTrack').innerHTML = '<p class="hq-msg">Abrindo…</p>';
    try { this.arch = await openRecord(rec); }
    catch (e) { if (this.rec === rec) $('#hqTrack').innerHTML = `<p class="hq-msg">${esc(e.message || 'Não foi possível abrir.')}</p>`; return; }
    if (this.rec !== rec) { this.arch.destroy && this.arch.destroy(); return; }
    this.n = this.arch.n;
    if (rec.pages !== this.n) rec.pages = this.n;
    rec.lastOpenedAt = Date.now(); store.saveBook(rec, { soon: true });
    this.i = Math.max(0, Math.min(this.n - 1, (rec.progress?.page || 1) - 1));
    this.buildThumbs();
    this.applyView();
    this.resetZoom();
    this.setUi(true);
    this.render();
  },
  close(silent) {
    this.countPage();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    for (const u of this.thumbs.values()) URL.revokeObjectURL(u);
    this.urls.clear(); this.thumbs.clear(); this.loading.clear();
    this.io?.disconnect(); this.tio?.disconnect(); this.io = this.tio = null;
    if (this.arch && this.arch.destroy) this.arch.destroy();
    this.arch = null; this.rec = null; this.n = 0;
    $('#hqMenu').hidden = true;
    if (!silent) { document.body.style.overflow = ''; try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {} }
  },

  /* ---- imagens ---- */
  url(i) {
    if (i < 0 || i >= this.n) return Promise.resolve(null);
    if (this.urls.has(i)) return Promise.resolve(this.urls.get(i));
    if (!this.loading.has(i)) {
      const arch = this.arch;
      this.loading.set(i, arch.page(i).then((b) => {
        if (this.arch !== arch) return null;
        const u = URL.createObjectURL(b); this.urls.set(i, u); return u;
      }).catch(() => null).finally(() => this.loading.delete(i)));
    }
    return this.loading.get(i);
  },
  /** Mantém só as páginas próximas na memória (HQs podem ter centenas de páginas grandes). */
  trim(keepFrom, keepTo) {
    for (const [i, u] of this.urls) if (i < keepFrom || i > keepTo) { if ($(`#hqTrack img[data-i="${i}"]`)) continue; URL.revokeObjectURL(u); this.urls.delete(i); }
  },
  prefetch() {
    const a = this.i, span = this.view.layout === 'double' ? 4 : 3;
    for (let k = 1; k <= span; k++) { this.url(a + k); }
    this.url(a - 1);
    this.trim(a - 4, a + 8);
  },
  async thumb(i) {
    if (this.thumbs.has(i)) return this.thumbs.get(i);
    const arch = this.arch;
    try {
      const b = await arch.page(i); if (this.arch !== arch) return null;
      const bmp = await createImageBitmap(b, { resizeWidth: 120, resizeQuality: 'medium' });
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); bmp.close && bmp.close();
      const u = URL.createObjectURL(await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.7)));
      this.thumbs.set(i, u); return u;
    } catch (e) { return null; }
  },
  buildThumbs() {
    const strip = $('#hqThumbs');
    strip.dir = this.rtl ? 'rtl' : 'ltr';
    strip.innerHTML = Array.from({ length: this.n }, (_, i) => `<button class="hq-th" data-i="${i}" aria-label="Página ${i + 1}"><span>${i + 1}</span></button>`).join('');
    this.tio = new IntersectionObserver((ents) => {
      for (const e of ents) if (e.isIntersecting && !e.target.dataset.done) {
        e.target.dataset.done = '1';
        const i = +e.target.dataset.i;
        this.thumb(i).then((u) => { if (u && e.target.isConnected) e.target.insertAdjacentHTML('afterbegin', `<img src="${u}" alt="">`); });
      }
    }, { root: strip, rootMargin: '0px 300px' });
    for (const b of strip.children) this.tio.observe(b);
  },

  /* ---- páginas ---- */
  spreadStart(i) { return this.view.layout === 'double' && i > 0 ? i - ((i - 1) % 2) : i; },
  spread(i) { const s = this.spreadStart(i); return this.view.layout === 'double' && s > 0 && s + 1 < this.n ? [s, s + 1] : [s]; },
  step(dir) {
    if (this.view.layout !== 'double') return this.i + dir;
    const s = this.spreadStart(this.i);
    if (dir > 0) return s === 0 ? 1 : s + 2;
    return s <= 1 ? 0 : s - 2;
  },
  async render() {
    if (!this.arch) return;
    const v = this.view, track = $('#hqTrack');
    if (v.layout === 'vertical') return this.renderVertical();
    this.io?.disconnect(); this.io = null;
    this.i = this.spreadStart(this.i);
    const pages = this.spread(this.i);
    const order = this.rtl ? [...pages].reverse() : pages;
    const urls = await Promise.all(order.map((p) => this.url(p)));
    if (!this.arch) return;
    track.innerHTML = `<div class="hq-spread ${order.length > 1 ? 'two' : ''}" id="hqSpread">${order.map((p, k) => urls[k] ? `<img data-i="${p}" src="${urls[k]}" alt="Página ${p + 1}" draggable="false">` : `<div class="hq-msg">Não foi possível carregar a página ${p + 1}.</div>`).join('')}</div>`;
    $('#hqStage').scrollTop = 0; $('#hqStage').scrollLeft = 0;
    if (this.view.fit === 'original') for (const img of track.querySelectorAll('img')) this.sizeOriginal(img);
    this.resetTransform();
    this.onPage();
    this.prefetch();
  },
  renderVertical() {
    const track = $('#hqTrack'), stage = $('#hqStage');
    if (!track.querySelector('.hq-vlist')) {
      track.innerHTML = `<div class="hq-vlist">${Array.from({ length: this.n }, (_, i) => `<div class="hq-vp" data-i="${i}"></div>`).join('')}</div>`;
      this.io?.disconnect();
      this.io = new IntersectionObserver((ents) => {
        for (const e of ents) {
          const box = e.target, i = +box.dataset.i;
          if (e.isIntersecting && !box.firstChild) {
            this.url(i).then((u) => {
              if (!u || !box.isConnected || box.firstChild) return;
              const img = new Image(); img.dataset.i = i; img.alt = `Página ${i + 1}`; img.draggable = false;
              img.onload = () => {
                if (!box.isConnected || box.firstChild) return;
                const st = $('#hqStage'), above = box.getBoundingClientRect().bottom <= st.getBoundingClientRect().top + 1, h0 = box.offsetHeight;
                box.appendChild(img); box.style.minHeight = '';
                if (above) { this.autoScroll = true; st.scrollTop += box.offsetHeight - h0; clearTimeout(this.azT); this.azT = setTimeout(() => (this.autoScroll = false), 80); }
              };
              img.src = u;
            });
          } else if (!e.isIntersecting && box.firstChild && Math.abs(i - this.i) > 6) {
            box.style.minHeight = box.offsetHeight + 'px'; box.innerHTML = '';
            const u = this.urls.get(i); if (u) { URL.revokeObjectURL(u); this.urls.delete(i); }
          }
        }
      }, { root: stage, rootMargin: '1800px 0px' });
      for (const b of track.querySelectorAll('.hq-vp')) this.io.observe(b);
    }
    const target = track.querySelector(`.hq-vp[data-i="${this.i}"]`);
    if (target) { this.autoScroll = true; stage.scrollTop += target.getBoundingClientRect().top - stage.getBoundingClientRect().top; setTimeout(() => (this.autoScroll = false), 150); }
    this.resetTransform();
    this.onPage();
  },
  trackVertical() {
    if (this.view.layout !== 'vertical' || this.autoScroll || !this.arch) return;
    const stage = $('#hqStage'), y = stage.getBoundingClientRect().top + stage.clientHeight * 0.35;
    const boxes = $$('#hqTrack .hq-vp'); let lo = 0, hi = boxes.length - 1, ans = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (boxes[mid].getBoundingClientRect().top <= y) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    if (ans !== this.i) { this.countPage(); this.i = ans; this.onPage(); }
  },
  onPage() {
    const rec = this.rec; if (!rec) return;
    const pages = this.view.layout === 'vertical' ? [this.i] : this.spread(this.i);
    const first = pages[0] + 1, last = pages[pages.length - 1] + 1;
    $('#hqLabel').textContent = `${first === last ? first : first + '–' + last} / ${this.n}`;
    const sl = $('#hqSlider'); sl.max = this.n; sl.value = first; sl.dir = this.rtl ? 'rtl' : 'ltr';
    $$('#hqThumbs .hq-th.cur').forEach((x) => x.classList.remove('cur'));
    const th = $(`#hqThumbs .hq-th[data-i="${pages[0]}"]`);
    if (th) { th.classList.add('cur'); if (this.ui) th.scrollIntoView({ block: 'nearest', inline: 'center' }); }
    this.shownAt = Date.now(); this.shownPages = pages;
    rec.progress = { page: last, at: Date.now() };
    if (last >= this.n && !rec.finished) { rec.finished = true; rec.finishedAt = Date.now(); toast('Fim! Quadrinho marcado como lido.', 3000); }
    clearTimeout(this.saveT); this.saveT = setTimeout(() => store.saveBook(rec, { soon: true }), 500);
  },
  countPage() {
    // página conta como lida se ficou à vista por 2,5 s
    if (this.rec && this.shownPages && Date.now() - this.shownAt > 2500) for (const p of this.shownPages) store.addPage(this.rec.id, p + 1);
    this.shownPages = null;
  },

  /* ---- navegação ---- */
  go(i, { anim = 0 } = {}) {
    if (!this.arch) return;
    i = Math.max(0, Math.min(this.n - 1, i));
    if (this.view.layout === 'vertical') { this.countPage(); this.i = i; this.renderVertical(); return; }
    if (this.spreadStart(i) === this.spreadStart(this.i) && !anim) return;
    this.countPage();
    if (anim && !reduced()) return this.slide(anim, 0, i);
    this.i = i; this.render();
  },
  /** dir lógico: +1 = próxima página, -1 = anterior. */
  turn(dir) {
    if (!this.arch) return;
    if (this.turning) { this.queued = dir; return; } // apertou durante a animação: vira logo em seguida
    if (this.view.layout === 'vertical') { const st = $('#hqStage'); st.scrollBy({ top: dir * st.clientHeight * 0.85, behavior: reduced() ? 'auto' : 'smooth' }); return; }
    const n = this.step(dir);
    if (n < 0 || n >= this.n) { toast(dir > 0 ? 'Última página.' : 'Primeira página.', 1500); return; }
    this.go(n, { anim: dir });
  },
  /** Animação: a página sai para o lado e a próxima entra (direção visual respeita o mangá). */
  async slide(dir, fromX, target) {
    this.turning = true;
    const sp = $('#hqTrack'), w = $('#hqStage').clientWidth;
    const vis = this.rtl ? -dir : dir; // +1: a página sai para a esquerda
    const go = (x, ms, op) => new Promise((r) => { sp.style.transition = `transform ${ms}ms cubic-bezier(.22,.7,.25,1), opacity ${ms}ms`; sp.style.transform = `translateX(${x}px)`; sp.style.opacity = op; setTimeout(r, ms + 20); });
    sp.style.transition = 'none'; sp.style.transform = `translateX(${fromX}px)`;
    await go(-vis * w, Math.max(110, 220 * (1 - Math.abs(fromX) / w)), 0.25);
    this.i = target != null ? target : this.step(dir);
    await this.render();
    sp.style.transition = 'none'; sp.style.transform = `translateX(${vis * w * 0.5}px)`; sp.style.opacity = 0.25; void sp.offsetWidth;
    await go(0, 230, 1);
    sp.style.transition = ''; sp.style.transform = ''; sp.style.opacity = '';
    this.turning = false;
    const q = this.queued; this.queued = 0;
    if (q) this.turn(q);
  },

  /* ---- zoom ----
     Página ajustada à tela: zoom por transformação (com arraste para mover).
     Largura, tamanho original e rolagem vertical: zoom de verdade no tamanho das imagens (a rolagem continua natural). */
  lz: 1,
  layoutZoom() { return this.view.layout === 'vertical' || this.view.fit !== 'contain'; },
  scale() { return this.layoutZoom() ? this.lz : this.z.s; },
  resetTransform() { this.z = { s: 1, x: 0, y: 0 }; this.applyZoom(); },
  resetZoom() { this.z = { s: 1, x: 0, y: 0 }; this.applyZoom(); this.setLz(1); },
  applyZoom() {
    const el = $('#hqSpread');
    if (el) { const { s, x, y } = this.z; el.style.transform = s === 1 ? '' : `translate(${x}px, ${y}px) scale(${s})`; }
    $('#hqStage').classList.toggle('zoomed', this.z.s > 1);
    this.zoomLabel();
  },
  setLz(v) {
    const r = v / (this.lz || 1);
    if (Math.abs(r - 1) > 0.0001) for (const box of $$('#hqTrack .hq-vp')) if (!box.firstChild && box.style.minHeight) box.style.minHeight = (parseFloat(box.style.minHeight) * r) + 'px';
    this.lz = v;
    const st = $('#hqStage');
    st.style.setProperty('--hqz', String(v));
    st.dataset.z = v > 1.001 ? '1' : '';
    if (this.view.fit === 'original' && this.view.layout !== 'vertical') for (const img of $$('#hqTrack img')) this.sizeOriginal(img);
    this.zoomLabel();
  },
  sizeOriginal(img) {
    const go = () => { if (img.naturalWidth) img.style.width = Math.round(img.naturalWidth * this.lz) + 'px'; };
    if (img.complete) go(); else img.addEventListener('load', go, { once: true });
  },
  zoomLabel() { const el = $('#hqZVal'); if (el) el.textContent = Math.round(this.scale() * 100) + '%'; },
  zoomAt(cx, cy, s) {
    const stage = $('#hqStage'), st = stage.getBoundingClientRect();
    const px = cx - st.left, py = cy - st.top;
    if (this.layoutZoom()) {
      const max = 4, min = this.view.fit === 'original' && this.view.layout !== 'vertical' ? 0.25 : 1;
      const nv = Math.max(min, Math.min(max, s)), r = nv / this.lz;
      if (Math.abs(r - 1) < 0.001) return;
      const sl = stage.scrollLeft, sTop = stage.scrollTop;
      const hit = document.elementFromPoint(cx, cy);
      const anchor = hit && hit.closest && hit.closest('#hqTrack .hq-vp, #hqTrack .hq-spread img');
      const a0 = anchor && anchor.getBoundingClientRect();
      const fx = a0 && a0.width ? (cx - a0.left) / a0.width : 0, fy = a0 && a0.height ? (cy - a0.top) / a0.height : 0;
      this.autoScroll = true;
      this.setLz(nv);
      if (anchor && anchor.isConnected && a0.width && a0.height) {
        // o mesmo ponto da mesma página continua sob o dedo/cursor
        const a1 = anchor.getBoundingClientRect();
        stage.scrollLeft += a1.left + fx * a1.width - cx;
        stage.scrollTop += a1.top + fy * a1.height - cy;
      } else {
        stage.scrollLeft = (sl + px) * r - px;
        stage.scrollTop = (sTop + py) * r - py;
      }
      clearTimeout(this.azT); this.azT = setTimeout(() => { this.autoScroll = false; this.trackVertical(); }, 120);
      return;
    }
    const z = this.z;
    s = Math.max(1, Math.min(5, s));
    z.x = px - (px - z.x) * (s / z.s); z.y = py - (py - z.y) * (s / z.s); z.s = s;
    if (s === 1) { z.x = 0; z.y = 0; }
    this.clamp(); this.applyZoom();
  },
  /** Volta a 100% mantendo o centro da tela no lugar (na rolagem vertical não pula páginas). */
  zoomTo1() {
    if (this.layoutZoom()) { const r = $('#hqStage').getBoundingClientRect(); this.zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1); }
    else this.resetTransform();
  },
  zoomCenter(f) { const r = $('#hqStage').getBoundingClientRect(); this.zoomAt(r.left + r.width / 2, r.top + r.height / 2, this.scale() * f); },
  clamp() {
    const st = $('#hqStage'), z = this.z, W = st.clientWidth, H = st.clientHeight;
    const minX = W - W * z.s, minY = H - H * z.s;
    z.x = Math.min(0, Math.max(minX, z.x)); z.y = Math.min(0, Math.max(minY, z.y));
  },

  /* ---- preferências de leitura ---- */
  setView(patch) { store.saveSettings({ comicView: { ...this.view, ...patch } }); this.applyView(); this.resetZoom(); $('#hqTrack').innerHTML = ''; this.render(); this.drawMenu(); },
  bright() { const b = +(store.settings.comicBright ?? 1); return Math.max(0.4, Math.min(1.6, b || 1)); },
  applyBright() { const b = this.bright(); $('#hqTrack').style.filter = Math.abs(b - 1) > 0.001 ? `brightness(${b})` : ''; },
  applyView() {
    this.applyBright();
    const v = this.view, st = $('#hqStage');
    st.dataset.layout = v.layout; st.dataset.fit = v.fit;
    $('#hqDirBadge').hidden = !this.rtl;
  },
  setUi(on) { this.ui = on; $('#view-hq').classList.toggle('hq-chrome-off', !on); if (on) { const th = $('#hqThumbs .hq-th.cur'); th && th.scrollIntoView({ block: 'nearest', inline: 'center' }); } },
  drawMenu() {
    const v = this.view, opt = (k, val, l) => `<button data-hqv="${k}:${val}" class="${(k === 'rtl' ? String(this.rtl) : v[k]) === val ? 'active' : ''}">${l}</button>`;
    $('#hqMenu').innerHTML = `
      <div class="hq-mrow"><span>Sentido</span><div class="seg glass small">${opt('rtl', 'false', 'Ocidental →')}${opt('rtl', 'true', '← Mangá')}</div></div>
      <div class="hq-mrow"><span>Páginas</span><div class="seg glass small">${opt('layout', 'single', 'Uma')}${opt('layout', 'double', 'Duas')}${opt('layout', 'vertical', 'Rolagem')}</div></div>
      <div class="hq-mrow"><span>Ajuste</span><div class="seg glass small">${opt('fit', 'contain', 'Tela')}${opt('fit', 'width', 'Largura')}${opt('fit', 'original', 'Original')}</div></div>
      <div class="hq-mrow"><span>Brilho <output id="hqBrightOut">${Math.round(this.bright() * 100)}%</output></span><input type="range" id="hqBright" min="0.4" max="1.6" step="0.02" value="${this.bright()}" aria-label="Brilho das páginas"></div>
      <label class="hq-mrow" for="hqAwake"><span>Tela sempre ligada <small id="hqAwakeState" class="muted">${store.settings.keepAwake !== false && (wake.mode === 'native' || wake.mode === 'video') ? 'Ativa' : wake.mode === 'blocked' ? 'Toque na tela para ativar' : ''}</small></span><input type="checkbox" id="hqAwake" class="switch" ${store.settings.keepAwake !== false ? 'checked' : ''}></label>
      <p class="hint">Toque nas bordas para virar a página, no centro para mostrar ou esconder os controles. Duplo toque ou pinça para zoom.</p>`;
  },
};

/* ======================= gestos e teclado do leitor ======================= */
export function bindViewer({ onBack, onAwakeChange }) {
  const stage = $('#hqStage');
  const pts = new Map();
  let g = null, lastTap = 0, tapT = 0, lastTapXY = null, wheelAcc = 0, wheelT = 0;
  let multi = false; // houve dois dedos neste gesto: bloqueia arraste de página e toques até soltar todos
  const TAP_WAIT = 320, DOUBLE_TAP = 300; // o toque simples espera passar a janela do duplo toque

  $('#hqBack').onclick = () => onBack();
  $('#hqMenuBtn').onclick = (e) => { e.stopPropagation(); const m = $('#hqMenu'); viewer.drawMenu(); m.hidden = !m.hidden; };
  $('#hqMenu').addEventListener('input', (e) => {
    if (e.target.id !== 'hqBright') return;
    store.saveSettings({ comicBright: Math.round(+e.target.value * 100) / 100 });
    viewer.applyBright(); $('#hqBrightOut').textContent = Math.round(viewer.bright() * 100) + '%';
  });
  $('#hqMenu').addEventListener('change', (e) => {
    if (e.target.id !== 'hqAwake') return;
    store.saveSettings({ keepAwake: e.target.checked });
    onAwakeChange && onAwakeChange();
  });
  $('#hqMenu').onclick = (e) => {
    const b = e.target.closest('[data-hqv]'); if (!b) return;
    const [k, val] = b.dataset.hqv.split(':');
    if (k === 'rtl') { viewer.rec.rtl = val === 'true'; store.saveBook(viewer.rec); $('#hqThumbs').dir = viewer.rtl ? 'rtl' : 'ltr'; viewer.applyView(); viewer.render(); viewer.drawMenu(); return; }
    viewer.setView({ [k]: val });
  };
  document.addEventListener('click', (e) => { if (!e.target.isConnected) return; if (!$('#hqMenu').hidden && !e.target.closest('#hqMenu,#hqMenuBtn')) $('#hqMenu').hidden = true; });
  $('#hqFull').onclick = async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await $('#view-hq').requestFullscreen(); }
    catch (e) { toast('Tela cheia não está disponível aqui.', 2500); }
  };
  $('#hqSlider').addEventListener('input', (e) => { $('#hqLabel').textContent = `${e.target.value} / ${viewer.n}`; });
  $('#hqSlider').addEventListener('change', (e) => viewer.go(+e.target.value - 1));
  $('#hqThumbs').addEventListener('click', (e) => { const b = e.target.closest('.hq-th'); if (b) viewer.go(+b.dataset.i); });
  $('#hqPrevBtn').onclick = () => viewer.turn(viewer.rtl ? 1 : -1);
  $('#hqNextBtn').onclick = () => viewer.turn(viewer.rtl ? -1 : 1);

  const tapAction = (x) => {
    const r = stage.getBoundingClientRect(), f = (x - r.left) / r.width;
    if (Math.abs(viewer.scale() - 1) > 0.01) { if (f >= 0.3 && f <= 0.7) viewer.setUi(!viewer.ui); return; }
    if (f < 0.3) viewer.turn(viewer.rtl ? 1 : -1);
    else if (f > 0.7) viewer.turn(viewer.rtl ? -1 : 1);
    else viewer.setUi(!viewer.ui);
  };

  stage.addEventListener('pointerdown', (e) => {
    if (!viewer.arch || e.target.closest('button,a,input')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2) {
      multi = true; clearTimeout(tapT); lastTap = 0;
      if (g && g.type === 'swipe') { const t = $('#hqTrack'); t.style.transition = ''; t.style.transform = ''; t.style.opacity = ''; }
      const [a, b] = [...pts.values()];
      g = { type: 'pinch', d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), s0: viewer.scale() };
      return;
    }
    g = { type: multi ? 'after' : 'pending', x: e.clientX, y: e.clientY, t: Date.now(), zx: viewer.z.x, zy: viewer.z.y, moved: false };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !g) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.type === 'pinch' && pts.size === 2) {
      if (window.TouchEvent && e.pointerType === 'touch') return; // tratado pelos eventos de toque
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      // escala relativa ao início da pinça; o ponto entre os dedos fica parado
      viewer.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, g.s0 * d / g.d0);
      return;
    }
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) g.moved = true;
    if (g.type === 'after' && g.moved) {
      // o dedo que sobrou da pinça: só move a página ampliada (nunca troca de página)
      if (viewer.z.s > 1) { g.type = 'pan'; g.x = e.clientX; g.y = e.clientY; g.zx = viewer.z.x; g.zy = viewer.z.y; try { stage.setPointerCapture(e.pointerId); } catch (x) {} return; }
      g.type = 'native'; return;
    }
    if (g.type === 'pending' && g.moved) {
      if (viewer.z.s > 1) { g.type = 'pan'; try { stage.setPointerCapture(e.pointerId); } catch (x) {} }
      else if (viewer.view.layout !== 'vertical' && viewer.lz <= 1.001 && !multi && Math.abs(dx) > Math.abs(dy) * 1.2 && Math.abs(dx) > 12 && !(viewer.view.fit !== 'contain' && stage.scrollWidth > stage.clientWidth + 4)) {
        g.type = 'swipe'; try { stage.setPointerCapture(e.pointerId); } catch (x) {}
        $('#hqTrack').style.transition = 'none';
      } else { g.type = 'native'; }
    }
    if (g.type === 'pan') { viewer.z.x = g.zx + dx; viewer.z.y = g.zy + dy; viewer.clamp(); viewer.applyZoom(); }
    if (g.type === 'swipe') {
      // arrastar para a esquerda = avançar (no mangá, o contrário)
      const logical = viewer.rtl ? (dx > 0 ? 1 : -1) : (dx < 0 ? 1 : -1);
      const nxt = viewer.step(logical);
      const edge = nxt < 0 || nxt >= viewer.n;
      g.dx = edge ? dx * 0.25 : dx;
      $('#hqTrack').style.transform = `translateX(${g.dx}px)`;
      $('#hqTrack').style.opacity = String(1 - Math.min(0.5, Math.abs(g.dx) / stage.clientWidth * 0.6));
    }
  });
  const end = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    const wasMulti = multi;
    if (pts.size === 0) multi = false;
    if (!g) return;
    if (g.type === 'pinch') { if (pts.size === 0) g = null; else { const [a] = [...pts.values()]; g = { type: 'after', x: a.x, y: a.y, t: Date.now(), zx: viewer.z.x, zy: viewer.z.y, moved: false }; } return; }
    const gg = g; g = null;
    if (gg.type === 'after' || wasMulti) return; // fim de um gesto de pinça: não é toque nem troca de página
    if (gg.type === 'swipe') {
      const w = stage.clientWidth, v = (gg.dx || 0) / Math.max(1, Date.now() - gg.t);
      const logical = viewer.rtl ? (gg.dx > 0 ? 1 : -1) : (gg.dx < 0 ? 1 : -1);
      const nxt = viewer.step(logical);
      if (nxt >= 0 && nxt < viewer.n && (Math.abs(gg.dx) > w * 0.2 || Math.abs(v) > 0.45)) { viewer.countPage(); viewer.slide(logical, gg.dx, nxt); }
      else { const t = $('#hqTrack'); t.style.transition = 'transform 200ms, opacity 200ms'; t.style.transform = ''; t.style.opacity = ''; setTimeout(() => (t.style.transition = ''), 220); }
      return;
    }
    if (gg.type !== 'pending' || gg.moved || e.type === 'pointercancel') return;
    // toque: duplo toque = zoom; toque simples (com espera curta) = navegar / mostrar controles
    const now = Date.now();
    if (now - lastTap < DOUBLE_TAP && lastTapXY && Math.hypot(e.clientX - lastTapXY.x, e.clientY - lastTapXY.y) < 40) {
      clearTimeout(tapT); lastTap = 0;
      if (viewer.scale() > 1.01) viewer.zoomAt(e.clientX, e.clientY, 1); else viewer.zoomAt(e.clientX, e.clientY, viewer.layoutZoom() ? 2 : 2.5);
      return;
    }
    lastTap = now; lastTapXY = { x: e.clientX, y: e.clientY };
    const x = e.clientX;
    clearTimeout(tapT);
    tapT = setTimeout(() => { if (multi) return; tapAction(x); }, TAP_WAIT);
  };
  let pinch0 = 1;
  attachPinch(stage, {
    enabled: () => !!viewer.arch,
    start: () => { pinch0 = viewer.scale(); clearTimeout(tapT); lastTap = 0; multi = true; },
    move: (sc, x, y) => viewer.zoomAt(x, y, pinch0 * sc),
    end: () => {},
  });
  $('#hqZIn').onclick = () => viewer.zoomCenter(1.25);
  $('#hqZOut').onclick = () => viewer.zoomCenter(1 / 1.25);
  $('#hqZVal').onclick = () => viewer.zoomTo1();
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('scroll', () => viewer.trackVertical(), { passive: true });
  stage.addEventListener('wheel', (e) => {
    if (!viewer.arch) return;
    if (e.ctrlKey) { e.preventDefault(); viewer.zoomAt(e.clientX, e.clientY, viewer.scale() * Math.exp(-e.deltaY * 0.01)); return; }
    if (viewer.view.layout === 'vertical' || viewer.z.s > 1 || viewer.lz > 1.001) return;
    const scrollable = stage.scrollHeight > stage.clientHeight + 4 || stage.scrollWidth > stage.clientWidth + 4;
    const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (scrollable && !horiz) {
      // no fim da página (ajuste por largura), continuar rolando vira a página
      const atEnd = e.deltaY > 0 && stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 2;
      const atStart = e.deltaY < 0 && stage.scrollTop <= 0;
      if (!atEnd && !atStart) return;
    }
    e.preventDefault();
    wheelAcc += horiz ? e.deltaX * (viewer.rtl ? -1 : 1) : e.deltaY;
    clearTimeout(wheelT); wheelT = setTimeout(() => (wheelAcc = 0), 220);
    if (Math.abs(wheelAcc) > 80 && !viewer.turning) { viewer.turn(wheelAcc > 0 ? 1 : -1); wheelAcc = 0; }
  }, { passive: false });

  document.addEventListener('keydown', (e) => {
    if (!viewer.active || $('#view-hq').hidden || e.target.closest('input,select,textarea') || !$('#modal').hidden) return;
    const k = e.key;
    if (k === 'ArrowRight') { e.preventDefault(); viewer.turn(viewer.rtl ? -1 : 1); }
    else if (k === 'ArrowLeft') { e.preventDefault(); viewer.turn(viewer.rtl ? 1 : -1); }
    else if (k === 'PageDown' || (k === ' ' && !e.target.closest('button'))) { e.preventDefault(); viewer.turn(1); }
    else if (k === 'PageUp') { e.preventDefault(); viewer.turn(-1); }
    else if (k === 'Home') { e.preventDefault(); viewer.go(0); }
    else if (k === 'End') { e.preventDefault(); viewer.go(viewer.n - 1); }
    else if (k === '+' || k === '=') { e.preventDefault(); viewer.zoomCenter(1.25); }
    else if (k === '-' || k === '_') { e.preventDefault(); viewer.zoomCenter(1 / 1.25); }
    else if (k === 'f' || k === 'F') $('#hqFull').click();
    else if (k === 'Escape') { if (!$('#hqMenu').hidden) { e.preventDefault(); $('#hqMenu').hidden = true; } else if (viewer.scale() !== 1) { e.preventDefault(); viewer.zoomTo1(); } }
  });
  let rz;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (viewer.active && !$('#view-hq').hidden) { viewer.resetZoom(); if (viewer.view.layout === 'vertical') viewer.renderVertical(); } }, 200); });
}
