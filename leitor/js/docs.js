/* Documentos: abre PDFs (pdf.js) e converte outros formatos de texto num "livro de texto" paginado.
   Formatos: EPUB, MOBI/AZW/AZW3/PRC (Kindle sem DRM), DOCX, ODT, FB2, RTF, HTML/XHTML, Markdown, TXT e qualquer arquivo de texto puro. */
import { openPdf, openPdfBlob, openPdfUrl, downloadWithProgress, readMeta, renderCover, renderPage, extractPage, detectLang } from './pdftext.js';

export const ACCEPT = '.pdf,.epub,.mobi,.azw,.azw3,.prc,.docx,.odt,.fb2,.rtf,.html,.htm,.xhtml,.md,.markdown,.txt,.text,.cbr,.cbz,.cb7,.cbt,application/pdf,application/epub+zip,text/*';
export const FORMATS_LABEL = 'PDF, EPUB, MOBI/AZW3, DOCX, ODT, FB2, RTF, HTML, Markdown, TXT e quadrinhos (CBR, CBZ, CB7, CBT)';

/* ---------------- livro de texto ---------------- */
const PAGE_CHARS = 1700;
const CHAP = /^(cap[ií]tulo|chapter|parte|part|livro|book|pr[óo]logo|prologue|ep[íi]logo|epilogue|introdu[çc][ãa]o|introduction|pref[áa]cio|preface)\b/i;
/** Divide os blocos em páginas de tamanho estável (não depende da fonte), quebrando em capítulos. */
export function paginate(blocks) {
  const pages = []; let cur = [], len = 0;
  const flush = () => { if (cur.length) pages.push(cur); cur = []; len = 0; };
  for (const b of blocks) {
    const t = b.t.trim(); if (!t) continue;
    if (b.h && (b.lv || 2) <= 2 && len > PAGE_CHARS * 0.25) flush();
    if (t.length > PAGE_CHARS * 1.3 && !b.h) {
      // parágrafo enorme: quebra em frases
      const sents = t.match(/[^.!?…]+(?:[.!?…]+["'”»)\]]*|$)\s*/g) || [t];
      let part = '';
      for (const s of sents) {
        if ((part + s).length > PAGE_CHARS * 0.9 && part) { if (len + part.length > PAGE_CHARS && len) flush(); cur.push({ t: part.trim(), h: false }); len += part.length; part = ''; }
        part += s;
      }
      if (part.trim()) { if (len + part.length > PAGE_CHARS * 1.15 && len) flush(); cur.push({ t: part.trim(), h: false }); len += part.length; }
      continue;
    }
    if (len + t.length > PAGE_CHARS * 1.15 && len) flush();
    cur.push({ t, h: !!b.h }); len += t.length;
  }
  flush();
  return pages.length ? pages : [[{ t: '(documento sem texto)', h: false }]];
}

function textDoc(book) {
  const pages = paginate(book.blocks);
  return {
    kind: 'text', numPages: pages.length,
    async paras(n) { return pages[n - 1] || []; },
    destroy() {},
  };
}

function pdfDoc(pdf) {
  return {
    kind: 'pdf', numPages: pdf.numPages, pdf,
    paras: (n) => extractPage(pdf, n),
    renderPage: (n, canvas, w) => renderPage(pdf, n, canvas, w),
    async aspect(n) { const pg = await pdf.getPage(n); const vp = pg.getViewport({ scale: 1 }); return vp.width / vp.height; },
    destroy() { pdf.destroy(); },
  };
}

/** Livro feito só de imagens (CBR/CBZ/CB7/CBT): cada página é uma imagem, mostrada como no modo Original do PDF. */
async function imagesDoc(blob) {
  const { openImagePages } = await import('./comics.js');
  const arch = await openImagePages(blob);
  const sizes = {};
  const bitmap = async (n) => createImageBitmap(await arch.page(n - 1));
  return {
    kind: 'pdf', imagesOnly: true, numPages: arch.n,
    async paras() { return []; },
    async renderPage(n, canvas, cssWidth) {
      const bmp = await bitmap(n);
      sizes[n] = bmp.width / bmp.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      let scale = (cssWidth / bmp.width) * dpr;
      const MAX_PX = 14e6, area = bmp.width * bmp.height * scale * scale;
      if (area > MAX_PX) scale *= Math.sqrt(MAX_PX / area);
      canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale));
      canvas.style.width = cssWidth + 'px';
      const g = canvas.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close && bmp.close();
    },
    async aspect(n) { if (!sizes[n]) { const b = await bitmap(n); sizes[n] = b.width / b.height; b.close && b.close(); } return sizes[n]; },
    destroy() { arch.destroy && arch.destroy(); },
  };
}

/** Abre o arquivo salvo de um livro (PDF original, o JSON convertido ou o arquivo de imagens de um CBR/CBZ). */
export async function openBookFile(blob, book) {
  if (book.format === 'images') return imagesDoc(blob);
  if (book.format === 'text' || blob.type === 'application/json') return textDoc(JSON.parse(await blob.text()));
  return pdfDoc(await openPdfBlob(blob));
}

/** Livro que não está neste aparelho: abre direto da nuvem (PDF por partes quando possível), mostrando o progresso,
 *  e guarda o arquivo completo no aparelho para a próxima vez. */
export async function openBookRemote(book, url, onProgress, keep) {
  if (book.format === 'pdf') {
    const { pdf, full, size, downloaded } = await openPdfUrl(url, onProgress);
    if (downloaded) full().then((blob) => blob && keep(blob));
    else if (size <= 80 * 1024 * 1024) setTimeout(() => full().then((blob) => blob && keep(blob)).catch(() => {}), 6000);
    return pdfDoc(pdf);
  }
  const blob = await downloadWithProgress(await fetch(url), onProgress);
  keep(blob);
  return openBookFile(blob, book);
}

/* ---------------- importação ---------------- */
const ext = (name) => (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
export function isPdf(file, head) { return ext(file.name) === 'pdf' || file.type === 'application/pdf' || (head && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46); }

/** Converte qualquer arquivo suportado. PDF → {kind:'pdf', ...}; outros → {kind:'text', title, author, blocks, cover}. */
export async function importFile(file) {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(64, buf.byteLength));
  const base = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim();
  if (isPdf(file, head)) {
    const pdf = await openPdf(buf);
    const meta = await readMeta(pdf, file.name);
    const cover = await renderCover(pdf).catch(() => null);
    let sample = '';
    for (let p = 1; p <= Math.min(pdf.numPages, 12) && sample.length < 6000; p++) sample += (await extractPage(pdf, p)).map((x) => x.t).join(' ') + ' ';
    const out = { kind: 'pdf', title: meta.title, author: meta.author, cover, pages: pdf.numPages, sample, hasText: sample.replace(/\s/g, '').length > 40, blob: new Blob([buf], { type: 'application/pdf' }) };
    pdf.destroy();
    return out;
  }
  const e = ext(file.name);
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  let r;
  if (e === 'epub' || (isZip && await zipHas(buf, 'META-INF/container.xml'))) r = await parseEpub(buf);
  else if (e === 'docx' || (isZip && await zipHas(buf, 'word/document.xml'))) r = await parseDocx(buf);
  else if (e === 'odt' || (isZip && await zipHas(buf, 'content.xml'))) r = await parseOdt(buf);
  else if (['mobi', 'azw', 'azw3', 'prc', 'pdb'].includes(e) || isMobi(buf)) r = await parseMobi(buf);
  else if (e === 'doc') throw new Error('O formato .doc antigo do Word não é suportado. Salve como .docx (Arquivo → Salvar como) e adicione de novo.');
  else if (isZip) {
    // ZIP cheio de imagens é quadrinho: o app manda para a estante de HQs
    const imgs = [...zipIndex(buf).keys()].filter((n) => /\.(jpe?g|png|gif|webp|avif|bmp)$/i.test(n) && !/(^|\/)__MACOSX/.test(n));
    if (imgs.length >= 2) throw Object.assign(new Error('quadrinho'), { comic: true });
    throw new Error('Este arquivo compactado não é um livro reconhecido.');
  }
  else {
    const text = decodeText(buf);
    if (/^\s*\{\\rtf/.test(text)) r = parseRtf(text);
    else if (e === 'fb2' || /<FictionBook[\s>]/.test(text.slice(0, 2000))) r = await parseFb2(text);
    else if (['html', 'htm', 'xhtml'].includes(e) || /^\s*(<!doctype html|<html[\s>])/i.test(text.slice(0, 500))) r = parseHtmlBook(text);
    else if (['md', 'markdown'].includes(e)) r = parseMarkdown(text);
    else {
      if (!looksLikeText(text)) throw new Error('Não consegui ler texto neste arquivo. Formatos aceitos: ' + FORMATS_LABEL + '.');
      r = parseTxt(text);
    }
  }
  r.blocks = (r.blocks || []).map((b) => ({ t: clean(b.t), h: !!b.h, lv: b.lv })).filter((b) => b.t);
  if (!r.blocks.length) throw new Error('O documento não tem texto legível.');
  const title = (r.title || '').trim() || base;
  const author = (r.author || '').trim();
  const sample = r.blocks.slice(0, 200).map((b) => b.t).join(' ').slice(0, 20000);
  const lang = detectLang(sample);
  const cover = r.cover ? await shrinkImage(r.cover).catch(() => null) : null;
  const book = { v: 1, title, author, lang, blocks: r.blocks };
  return {
    kind: 'text', title: title.slice(0, 200), author: author.slice(0, 120), lang, sample, hasText: true,
    cover: cover || makeCover(title, author), pages: paginate(r.blocks).length,
    blob: new Blob([JSON.stringify(book)], { type: 'application/json' }),
  };
}

/* ---------------- utilidades ---------------- */
function clean(t) { return String(t || '').replace(/[­​﻿]/g, '').replace(/\s+/g, ' ').trim(); }
function decodeText(buf, enc) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
  if (!enc) { const m = new TextDecoder('latin1').decode(u8.slice(0, 300)).match(/encoding=["']([\w-]+)["']/i); if (m) enc = m[1]; }
  if (enc && !/utf-?8/i.test(enc)) { try { return new TextDecoder(enc).decode(u8); } catch (e) {} }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { return new TextDecoder('windows-1252').decode(u8); }
}
function looksLikeText(t) {
  const s = t.slice(0, 5000); if (!s.trim()) return false;
  const bad = (s.match(/[\x00-\x08\x0e-\x1f]/g) || []).length;
  return bad / s.length < 0.02;
}
async function blobToDataUrl(blob) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); }); }
async function shrinkImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const W = 300, H = 450, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    const s = Math.max(W / img.width, H / img.height); const w = img.width * s, h = img.height * s;
    g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    return c.toDataURL('image/jpeg', 0.75);
  } finally { URL.revokeObjectURL(url); }
}
/** Capa tipográfica para livros sem imagem de capa. */
export function makeCover(title, author) {
  const W = 300, H = 450, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  let hue = 0; for (const ch of title) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, `hsl(${hue} 38% 36%)`); gr.addColorStop(1, `hsl(${(hue + 35) % 360} 42% 20%)`);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1.5; g.strokeRect(16, 16, W - 32, H - 32);
  g.fillStyle = '#fff'; g.textAlign = 'center';
  const words = title.split(/\s+/); let size = 30, lines;
  for (; size >= 18; size -= 2) {
    g.font = `600 ${size}px Literata, Georgia, serif`; lines = []; let cur = '';
    for (const w of words) { const n = cur ? cur + ' ' + w : w; if (g.measureText(n).width > W - 60 && cur) { lines.push(cur); cur = w; } else cur = n; }
    if (cur) lines.push(cur);
    if (lines.length <= 5) break;
  }
  lines = lines.slice(0, 6);
  let y = 150 - lines.length * size * 0.6;
  for (const l of lines) { g.fillText(l, W / 2, y); y += size * 1.25; }
  if (author) { g.font = '400 15px Inter, system-ui, sans-serif'; g.globalAlpha = .85; g.fillText(author.slice(0, 40), W / 2, H - 50); }
  return c.toDataURL('image/jpeg', 0.8);
}

/* ---------------- zip (EPUB, DOCX, ODT) ---------------- */
function zipIndex(buf) {
  const d = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = buf.byteLength - 22;
  while (eocd >= 0 && d.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Arquivo compactado inválido.');
  const count = d.getUint16(eocd + 10, true); let p = d.getUint32(eocd + 16, true);
  const files = new Map(), td = new TextDecoder();
  for (let i = 0; i < count && d.getUint32(p, true) === 0x02014b50; i++) {
    const method = d.getUint16(p + 10, true), csize = d.getUint32(p + 20, true), size = d.getUint32(p + 24, true);
    const nlen = d.getUint16(p + 28, true), xlen = d.getUint16(p + 30, true), clen = d.getUint16(p + 32, true), lho = d.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
    files.set(name, { method, csize, size, lho });
    p += 46 + nlen + xlen + clen;
  }
  return files;
}
async function zipRead(buf, files, name) {
  let f = files.get(name);
  if (!f) { const k = [...files.keys()].find((x) => x.toLowerCase() === name.toLowerCase() || decodeURIComponent(x) === name); f = k && files.get(k); }
  if (!f) return null;
  const d = new DataView(buf);
  const off = f.lho + 30 + d.getUint16(f.lho + 26, true) + d.getUint16(f.lho + 28, true);
  const data = new Uint8Array(buf, off, f.csize);
  if (f.method === 0) return data;
  if (f.method !== 8) throw new Error('Compressão não suportada no arquivo.');
  if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador é antigo demais para abrir este formato. Atualize o navegador.');
  const out = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  return new Uint8Array(out);
}
async function zipHas(buf, name) { try { return zipIndex(buf).has(name); } catch (e) { return false; } }
const xml = (s, type = 'application/xml') => new DOMParser().parseFromString(s, type);
const textOf = (u8) => decodeText(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
const first = (root, ...names) => { for (const n of names) { const el = root.getElementsByTagName(n)[0] || [...root.getElementsByTagName('*')].find((e) => e.localName === n.split(':').pop()); if (el && el.textContent.trim()) return el.textContent.trim(); } return ''; };

/* ---------------- HTML → blocos ---------------- */
const BLOCK = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'DT', 'DD', 'FIGCAPTION', 'TD', 'TH', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ASIDE', 'UL', 'OL', 'DL', 'TABLE', 'TR', 'TBODY', 'THEAD', 'FIGURE', 'CENTER', 'ADDRESS', 'BODY', 'MAIN', 'NAV', 'HR']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'NOSCRIPT', 'SVG', 'MATH', 'TEMPLATE', 'IFRAME', 'OBJECT', 'BUTTON', 'SELECT', 'TEXTAREA']);
export function htmlToBlocks(root) {
  const out = [];
  const tag = (el) => (el.localName || el.nodeName || '').toUpperCase();
  const hasBlockChild = (el) => { for (const c of el.children) { const t = tag(c); if (BLOCK.has(t) && !SKIP.has(t)) return true; if (!SKIP.has(t) && hasBlockChild(c)) return true; } return false; };
  const visit = (el) => {
    const t = tag(el);
    if (SKIP.has(t)) return;
    if (!hasBlockChild(el)) {
      const txt = el.textContent || '';
      if (txt.trim()) {
        const hm = t.match(/^H([1-6])$/);
        const cls = (el.getAttribute && (el.getAttribute('class') || '')) + ' ' + (el.getAttribute && (el.getAttribute('epub:type') || ''));
        const short = txt.trim().length < 120;
        const h = !!hm || (short && /\b(title|chapter|heading|titulo|capitulo|h[1-3])\b/i.test(cls));
        out.push({ t: txt, h, lv: hm ? +hm[1] : h ? 2 : 0 });
      }
      return;
    }
    // texto solto misturado com blocos: vira parágrafo próprio
    let loose = '';
    for (const c of el.childNodes) {
      if (c.nodeType === 3) loose += c.textContent;
      else if (c.nodeType === 1) {
        const ct = tag(c);
        if (BLOCK.has(ct) || hasBlockChild(c)) { if (loose.trim()) out.push({ t: loose }); loose = ''; visit(c); }
        else if (!SKIP.has(ct)) loose += c.textContent;
      }
    }
    if (loose.trim()) out.push({ t: loose });
  };
  visit(root);
  return out;
}
function parseHtmlDoc(s, xhtml) {
  let d = xhtml ? xml(s, 'application/xhtml+xml') : null;
  if (!d || d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(s, 'text/html');
  for (const br of [...d.getElementsByTagName('br')]) br.replaceWith(d.createTextNode(' '));
  return d;
}
function parseHtmlBook(s) {
  const d = parseHtmlDoc(s, false);
  const meta = (n) => d.querySelector(`meta[name="${n}"]`)?.getAttribute('content') || '';
  return { title: d.querySelector('title')?.textContent || '', author: meta('author'), blocks: htmlToBlocks(d.body || d.documentElement) };
}

/* ---------------- EPUB ---------------- */
async function parseEpub(buf) {
  const files = zipIndex(buf);
  const cont = xml(textOf(await zipRead(buf, files, 'META-INF/container.xml')));
  const opfPath = cont.getElementsByTagName('rootfile')[0]?.getAttribute('full-path') || [...files.keys()].find((k) => k.endsWith('.opf'));
  if (!opfPath) throw new Error('EPUB sem índice (OPF).');
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opf = xml(textOf(await zipRead(buf, files, opfPath)));
  if (files.has('META-INF/encryption.xml')) {
    const enc = textOf(await zipRead(buf, files, 'META-INF/encryption.xml'));
    // fontes "ofuscadas" são normais; DRM é quando o próprio texto (xhtml) está cifrado
    if ([...enc.matchAll(/CipherReference[^>]*URI="([^"]+)"/g)].some((m) => /\.(x?html?|xml)$/i.test(m[1]))) throw new Error('Este EPUB tem DRM (proteção contra cópia) e não pode ser aberto.');
  }
  const title = first(opf, 'dc:title', 'title'), author = first(opf, 'dc:creator', 'creator');
  const manifest = new Map();
  for (const it of opf.getElementsByTagName('item')) manifest.set(it.getAttribute('id'), { href: it.getAttribute('href'), type: it.getAttribute('media-type'), props: it.getAttribute('properties') || '' });
  const resolve = (href) => { const parts = (dir + decodeURIComponent(href.split('#')[0])).split('/'); const out = []; for (const p of parts) { if (p === '..') out.pop(); else if (p !== '.') out.push(p); } return out.join('/'); };
  const blocks = [];
  for (const ref of opf.getElementsByTagName('itemref')) {
    const it = manifest.get(ref.getAttribute('idref')); if (!it || !/html|xml/.test(it.type || 'html')) continue;
    if (/\bnav\b/.test(it.props)) continue;
    const data = await zipRead(buf, files, resolve(it.href)); if (!data) continue;
    const d = parseHtmlDoc(textOf(data), true);
    blocks.push(...htmlToBlocks(d.body || d.getElementsByTagName('body')[0] || d.documentElement));
  }
  // capa
  let cover = null;
  let cItem = [...manifest.values()].find((m) => /cover-image/.test(m.props));
  if (!cItem) { const id = [...opf.getElementsByTagName('meta')].find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content'); cItem = id && manifest.get(id); }
  if (!cItem) cItem = [...manifest.values()].find((m) => /image/.test(m.type || '') && /cover/i.test(m.href));
  if (cItem && /image/.test(cItem.type || 'image')) { const data = await zipRead(buf, files, resolve(cItem.href)); if (data) cover = new Blob([data], { type: cItem.type || 'image/jpeg' }); }
  return { title, author, blocks, cover };
}

/* ---------------- DOCX ---------------- */
async function parseDocx(buf) {
  const files = zipIndex(buf);
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const d = xml(textOf(await zipRead(buf, files, 'word/document.xml')));
  const blocks = [];
  for (const p of d.getElementsByTagNameNS(W, 'p')) {
    let t = '';
    for (const n of p.getElementsByTagNameNS(W, '*')) {
      if (n.localName === 't') t += n.textContent;
      else if (n.localName === 'tab') t += ' ';
      else if (n.localName === 'br' || n.localName === 'cr') t += ' ';
    }
    const style = p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') || p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttribute('w:val') || '';
    const hm = style.match(/(heading|t[íi]tulo|title|cabe[çc]alho)\s*(\d)?/i);
    blocks.push({ t, h: !!hm, lv: hm ? (+hm[2] || 1) : 0 });
  }
  let title = '', author = '';
  const core = await zipRead(buf, files, 'docProps/core.xml');
  if (core) { const c = xml(textOf(core)); title = first(c, 'dc:title', 'title'); author = first(c, 'dc:creator', 'creator'); }
  return { title, author, blocks };
}

/* ---------------- ODT ---------------- */
async function parseOdt(buf) {
  const files = zipIndex(buf);
  const T = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
  const d = xml(textOf(await zipRead(buf, files, 'content.xml')));
  const blocks = [];
  const txt = (el) => { let s = ''; for (const c of el.childNodes) { if (c.nodeType === 3) s += c.textContent; else if (c.localName === 's') s += ' '.repeat(+(c.getAttributeNS(T, 'c') || 1)); else if (c.localName === 'tab' || c.localName === 'line-break') s += ' '; else if (c.localName !== 'note') s += txt(c); } return s; };
  for (const el of d.getElementsByTagNameNS(T, '*')) {
    if (el.localName === 'h') blocks.push({ t: txt(el), h: true, lv: +(el.getAttributeNS(T, 'outline-level') || 1) });
    else if (el.localName === 'p') blocks.push({ t: txt(el) });
  }
  let title = '', author = '';
  const meta = await zipRead(buf, files, 'meta.xml');
  if (meta) { const m = xml(textOf(meta)); title = first(m, 'dc:title', 'title'); author = first(m, 'meta:initial-creator', 'initial-creator', 'dc:creator', 'creator'); }
  return { title, author, blocks };
}

/* ---------------- FB2 (FictionBook) ---------------- */
async function parseFb2(s) {
  const d = xml(s);
  if (d.getElementsByTagName('parsererror').length) throw new Error('Arquivo FB2 inválido.');
  const ti = d.getElementsByTagName('title-info')[0] || d;
  const title = first(ti, 'book-title');
  const au = ti.getElementsByTagName('author')[0];
  const author = au ? [first(au, 'first-name'), first(au, 'middle-name'), first(au, 'last-name')].filter(Boolean).join(' ') || first(au, 'nickname') : '';
  const blocks = [];
  const walk = (el, depth) => {
    for (const c of el.children) {
      const n = c.localName;
      if (n === 'title') { const t = [...c.getElementsByTagName('p')].map((p) => p.textContent).join(' — ') || c.textContent; blocks.push({ t, h: true, lv: Math.min(6, depth) }); }
      else if (n === 'subtitle') blocks.push({ t: c.textContent, h: true, lv: 3 });
      else if (n === 'p' || n === 'v' || n === 'text-author') blocks.push({ t: c.textContent });
      else if (n === 'empty-line' || n === 'image') continue;
      else walk(c, n === 'section' ? depth + 1 : depth);
    }
  };
  for (const body of d.getElementsByTagName('body')) walk(body, 1);
  let cover = null;
  const img = ti.getElementsByTagName('coverpage')[0]?.getElementsByTagName('image')[0];
  const href = img && (img.getAttribute('l:href') || img.getAttribute('xlink:href') || img.getAttribute('href') || [...img.attributes].find((a) => a.localName === 'href')?.value);
  if (href) {
    const bin = [...d.getElementsByTagName('binary')].find((b) => b.getAttribute('id') === href.replace(/^#/, ''));
    if (bin) { const raw = atob(bin.textContent.replace(/\s+/g, '')); const u8 = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i); cover = new Blob([u8], { type: bin.getAttribute('content-type') || 'image/jpeg' }); }
  }
  return { title, author, blocks, cover };
}

/* ---------------- RTF ---------------- */
function parseRtf(s) {
  let title = '', author = '';
  const mt = s.match(/\{\\info[\s\S]*?\\title\s+([^}]*)\}/); if (mt) title = rtfPlain(mt[1]);
  const ma = s.match(/\{\\info[\s\S]*?\\author\s+([^}]*)\}/); if (ma) author = rtfPlain(ma[1]);
  return { title, author, blocks: rtfPlain(s, true).split(/\n+/).map((t) => ({ t })) };
}
function rtfPlain(s, body) {
  let out = '', i = 0, depth = 0, uc = 1, skipDepth = -1;
  const DEST = /^(fonttbl|colortbl|stylesheet|info|pict|header|footer|headerl|headerr|footerl|footerr|object|themedata|colorschememapping|datastore|latentstyles|listtable|listoverridetable|rsidtbl|generator|xmlnstbl|filetbl|revtbl|fldinst)$/;
  const cp = new TextDecoder('windows-1252');
  while (i < s.length) {
    const c = s[i];
    if (c === '{') { depth++; i++; if (s.startsWith('\\*', i)) { if (skipDepth < 0) skipDepth = depth; } continue; }
    if (c === '}') { if (depth === skipDepth) skipDepth = -1; depth--; i++; continue; }
    if (c === '\\') {
      const m = s.slice(i).match(/^\\([a-zA-Z]+)(-?\d+)? ?|^\\'([0-9a-fA-F]{2})|^\\(.)/);
      if (!m) { i++; continue; }
      i += m[0].length;
      if (skipDepth >= 0) continue;
      if (m[3]) { out += cp.decode(new Uint8Array([parseInt(m[3], 16)])); continue; }
      if (m[4]) { if (m[4] === '~') out += ' '; else if ('\\{}'.includes(m[4])) out += m[4]; continue; }
      const w = m[1], n = m[2];
      if (DEST.test(w) && body) { skipDepth = depth; continue; }
      if (w === 'par' || w === 'line' || w === 'sect' || w === 'page') out += '\n';
      else if (w === 'tab') out += ' ';
      else if (w === 'uc') uc = +n;
      else if (w === 'u') { let code = +n; if (code < 0) code += 65536; out += String.fromCharCode(code); i += uc; }
      else if (w === 'emdash') out += '—'; else if (w === 'endash') out += '–';
      else if (w === 'lquote') out += '‘'; else if (w === 'rquote') out += '’'; else if (w === 'ldblquote') out += '“'; else if (w === 'rdblquote') out += '”';
      continue;
    }
    if (skipDepth < 0 && c !== '\r' && c !== '\n') out += c;
    i++;
  }
  return out;
}

/* ---------------- Markdown e TXT ---------------- */
function parseMarkdown(s) {
  const blocks = []; let para = []; let fence = false;
  const flush = () => { if (para.length) blocks.push({ t: para.join(' ') }); para = []; };
  const inline = (t) => t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]{1,3}([^*_`~]+)[*_`~]{1,3}/g, '$1').replace(/<[^>]+>/g, '');
  let title = '';
  for (const line of s.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; flush(); continue; }
    if (fence) { if (line.trim()) blocks.push({ t: line }); continue; }
    const h = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { flush(); const t = inline(h[2]); if (!title && h[1].length === 1) title = t; blocks.push({ t, h: true, lv: h[1].length }); continue; }
    if (!line.trim() || /^\s*([-*_]\s*){3,}$/.test(line)) { flush(); continue; }
    const li = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)/);
    if (li) { flush(); blocks.push({ t: inline(li[2]) }); continue; }
    para.push(inline(line.replace(/^\s*>\s?/, '')));
  }
  flush();
  return { title, blocks };
}
function parseTxt(s) {
  const lines = s.replace(/\r\n?/g, '\n').split('\n');
  const hasBlank = lines.filter((l) => !l.trim()).length > lines.length * 0.05;
  const blocks = [];
  const isHead = (t) => t.length < 80 && (CHAP.test(t) || /^([IVXLCDM]+|\d{1,3})[.)]?$/.test(t) || (t === t.toUpperCase() && /\p{Lu}{3}/u.test(t) && t.split(/\s+/).length <= 8));
  if (hasBlank) {
    let para = [];
    const flush = () => { if (!para.length) return; const t = para.join(' '); blocks.push({ t, h: para.length === 1 && isHead(t.trim()), lv: 2 }); para = []; };
    for (const l of lines) { if (!l.trim()) flush(); else para.push(l.trim()); }
    flush();
  } else {
    // um parágrafo por linha
    for (const l of lines) { const t = l.trim(); if (t) blocks.push({ t, h: isHead(t), lv: 2 }); }
  }
  return { title: '', blocks };
}

/* ---------------- MOBI / AZW / AZW3 / PRC (sem DRM) ---------------- */
function isMobi(buf) { if (buf.byteLength < 70) return false; const t = new TextDecoder('latin1').decode(new Uint8Array(buf, 60, 8)); return t === 'BOOKMOBI' || t === 'TEXtREAd'; }
function palmDoc(src) {
  const out = []; let i = 0;
  while (i < src.length) {
    const c = src[i++];
    if (c >= 1 && c <= 8) { for (let k = 0; k < c && i < src.length; k++) out.push(src[i++]); }
    else if (c <= 0x7f) out.push(c);
    else if (c >= 0xc0) { out.push(0x20, c ^ 0x80); }
    else { const v = (c << 8) | src[i++]; const dist = (v >> 3) & 0x7ff, n = (v & 7) + 3; for (let k = 0; k < n; k++) out.push(out[out.length - dist]); }
  }
  return new Uint8Array(out);
}
function trailing(rec, flags) {
  let size = 0;
  const varint = (end) => { let r = 0, shift = 0, pos = end; while (pos > 0) { const b = rec[--pos]; r |= (b & 0x7f) << shift; shift += 7; if (b & 0x80 || shift >= 28) break; } return r; };
  for (let f = flags >> 1; f; f >>= 1) if (f & 1) size += varint(rec.length - size);
  if (flags & 1) size += (rec[rec.length - size - 1] & 3) + 1;
  return size;
}
async function parseMobi(buf) {
  const d = new DataView(buf), u8 = new Uint8Array(buf);
  const n = d.getUint16(76);
  const off = (k) => d.getUint32(78 + k * 8);
  const rec = (k) => u8.subarray(off(k), k + 1 < n ? off(k + 1) : buf.byteLength);
  const r0 = off(0);
  const compression = d.getUint16(r0), textRecs = d.getUint16(r0 + 8), enc = d.getUint16(r0 + 12);
  if (enc !== 0) throw new Error('Este arquivo do Kindle tem DRM (proteção contra cópia) e não pode ser aberto.');
  if (compression === 17480) throw new Error('Este arquivo do Kindle usa uma compressão especial (HUFF/CDIC). Converta para EPUB (por exemplo no Calibre) e adicione de novo.');
  let title = new TextDecoder('latin1').decode(u8.subarray(0, 32)).replace(/\0.*$/, '').replace(/_/g, ' ');
  let author = '', coverOff = -1, firstImg = -1, extraFlags = 0, codepage = 1252;
  const isMobiHdr = new TextDecoder('latin1').decode(u8.subarray(r0 + 16, r0 + 20)) === 'MOBI';
  if (isMobiHdr) {
    const hlen = d.getUint32(r0 + 20);
    codepage = d.getUint32(r0 + 28);
    const nameOff = d.getUint32(r0 + 84), nameLen = d.getUint32(r0 + 88);
    if (nameLen) title = new TextDecoder(codepage === 65001 ? 'utf-8' : 'windows-1252').decode(u8.subarray(r0 + nameOff, r0 + nameOff + nameLen));
    firstImg = d.getUint32(r0 + 108);
    if (hlen >= 0xe4) extraFlags = d.getUint16(r0 + 242);
    if (d.getUint32(r0 + 128) & 0x40) {
      let p = r0 + 16 + hlen;
      if (new TextDecoder('latin1').decode(u8.subarray(p, p + 4)) === 'EXTH') {
        const cnt = d.getUint32(p + 8); p += 12;
        const td = new TextDecoder(codepage === 65001 ? 'utf-8' : 'windows-1252');
        for (let k = 0; k < cnt; k++) {
          const type = d.getUint32(p), len = d.getUint32(p + 4), data = u8.subarray(p + 8, p + len);
          if (type === 100 && !author) author = td.decode(data);
          if (type === 503) title = td.decode(data);
          if (type === 201) coverOff = new DataView(data.buffer, data.byteOffset, 4).getUint32(0);
          p += len;
        }
      }
    }
  }
  const parts = [];
  for (let k = 1; k <= textRecs && k < n; k++) {
    let r = rec(k);
    if (extraFlags) r = r.subarray(0, r.length - trailing(r, extraFlags));
    parts.push(compression === 2 ? palmDoc(r) : r);
  }
  const total = parts.reduce((a, p) => a + p.length, 0), all = new Uint8Array(total);
  let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  const html = new TextDecoder(codepage === 65001 ? 'utf-8' : 'windows-1252').decode(all);
  const doc = parseHtmlDoc(html.replace(/<mbp:pagebreak\s*\/?>/gi, '<hr>'), false);
  const blocks = /<[a-z]/i.test(html) ? htmlToBlocks(doc.body || doc.documentElement) : parseTxt(html).blocks;
  let cover = null;
  if (coverOff >= 0 && firstImg > 0 && firstImg + coverOff < n) { const img = rec(firstImg + coverOff); if (img.length > 100) cover = new Blob([img.slice()], { type: img[0] === 0x89 ? 'image/png' : img[0] === 0x47 ? 'image/gif' : 'image/jpeg' }); }
  return { title, author, blocks, cover };
}
