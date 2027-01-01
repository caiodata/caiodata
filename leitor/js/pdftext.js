/* Abertura de PDFs, extração de texto em parágrafos, capa e metadados. */
const pdfjsLib = window.pdfjsLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href;

/* Um só "motor" do PDF (worker) para o app todo: abrir outro livro não o carrega de novo. */
let sharedWorker = null;
function worker() {
  try { if (!sharedWorker || sharedWorker.destroyed) sharedWorker = new pdfjsLib.PDFWorker({ name: 'folha-pdf' }); } catch (e) { sharedWorker = null; }
  return sharedWorker || undefined;
}
const BASE = { isEvalSupported: false, disableFontFace: false };

/** Abre a partir de um ArrayBuffer (usado na importação; o buffer original continua utilizável). */
export async function openPdf(buffer) {
  const task = pdfjsLib.getDocument({ ...BASE, data: new Uint8Array(buffer.slice(0)), worker: worker() });
  return task.promise;
}

const RANGE_MIN = 3 * 1024 * 1024; // acima disso, lê só os pedaços necessários
/** Abre a partir de um Blob salvo no aparelho. Arquivos grandes são lidos aos pedaços: a primeira página
 *  aparece sem carregar o arquivo inteiro na memória (e sem cópias extras). */
export async function openPdfBlob(blob) {
  if (blob.size < RANGE_MIN) {
    const task = pdfjsLib.getDocument({ ...BASE, data: new Uint8Array(await blob.arrayBuffer()), worker: worker() });
    return task.promise;
  }
  const first = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  return openByRanges(blob.size, first, (begin, end) => blob.slice(begin, end).arrayBuffer());
}

/** Abre um PDF da nuvem. Se o servidor aceitar pedidos por partes, só baixa o que a página precisa
 *  (e o resto em segundo plano); se não, baixa o arquivo mostrando o progresso. Devolve {pdf, full}
 *  onde full é uma Promise do arquivo completo (para guardar no aparelho). */
export async function openPdfUrl(url, onProgress) {
  let r;
  try { r = await fetch(url, { headers: { Range: 'bytes=0-65535' } }); } catch (e) { r = null; }
  const total = r && r.status === 206 ? +((r.headers.get('Content-Range') || '').split('/')[1] || 0) : 0;
  // pela internet, um download contínuo é mais rápido que muitos pedidos pequenos; por partes só para arquivos enormes
  if (r && r.status === 206 && total > 100 * 1024 * 1024) {
    const first = new Uint8Array(await r.arrayBuffer());
    const pdf = await openByRanges(total, first, async (begin, end) => {
      const x = await fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` } });
      if (x.status !== 206) throw new Error('range');
      return x.arrayBuffer();
    });
    // o arquivo completo (para guardar no aparelho) só é baixado depois, para não disputar a internet com a página atual
    const full = () => fetch(url).then((x) => (x.ok ? x.blob() : null)).catch(() => null);
    return { pdf, full, size: total };
  }
  // sem partes: baixa tudo com progresso
  const blob = await downloadWithProgress(r && r.status === 200 ? r : await fetch(url), onProgress);
  return { pdf: await openPdfBlob(blob), full: () => Promise.resolve(blob), size: blob.size, downloaded: true };
}

export async function downloadWithProgress(resp, onProgress) {
  if (!resp.ok) throw new Error('Arquivo não encontrado na nuvem');
  const total = +(resp.headers.get('Content-Length') || 0);
  if (!resp.body || !resp.body.getReader) return resp.blob();
  const reader = resp.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress && onProgress(got, total);
  }
  return new Blob(parts, { type: resp.headers.get('Content-Type') || 'application/octet-stream' });
}

function openByRanges(length, first, read) {
  const tr = new pdfjsLib.PDFDataRangeTransport(length, first);
  tr.requestDataRange = (begin, end) => {
    read(begin, end).then((buf) => tr.onDataRange(begin, new Uint8Array(buf))).catch((e) => console.warn('pdf range', e));
  };
  const task = pdfjsLib.getDocument({ ...BASE, range: tr, length, rangeChunkSize: 131072, disableAutoFetch: true, disableStream: true, worker: worker() });
  return task.promise;
}

export async function readMeta(pdf, fileName) {
  let title = '', author = '';
  try {
    const m = await pdf.getMetadata();
    title = (m.info && m.info.Title || '').trim();
    author = (m.info && m.info.Author || '').trim();
  } catch (e) {}
  const base = fileName.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Títulos de metadados costumam ser lixo ("Microsoft Word - doc1.docx", "untitled").
  if (!title || /^(untitled|sem t[ií]tulo|microsoft word|document\d*|\d+)$|\.(docx?|indd|pdf)$/i.test(title) || title.length < 2) title = base;
  title = title.replace(/^Microsoft Word - /i, '');
  return { title: title.slice(0, 200), author: author.slice(0, 120) };
}

export async function renderCover(pdf, width = 300) {
  const page = await pdf.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const scale = width / vp1.width;
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(width * 1.5);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  // Centraliza verticalmente páginas mais baixas que 2:3; corta as mais altas.
  const dy = Math.max(0, (c.height - vp.height) / 2);
  ctx.translate(0, vp.height < c.height ? dy : 0);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  return c.toDataURL('image/jpeg', 0.72);
}

export async function renderPage(pdf, n, canvas, cssWidth) {
  const page = await pdf.getPage(n);
  const vp1 = page.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  let scale = (cssWidth / vp1.width) * dpr;
  // limite de pixels do canvas (o iPhone recusa canvas acima de ~16,7 milhões de pixels): no zoom alto, reduz a resolução
  const MAX_PX = 14e6, area = vp1.width * vp1.height * scale * scale;
  if (area > MAX_PX) scale *= Math.sqrt(MAX_PX / area);
  const vp = page.getViewport({ scale });
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  canvas.style.width = cssWidth + 'px';
  const task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
  await task.promise;
  page.cleanup();
}

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const ENDS = /[.!?…:;"”»)\]]$/;

/** Extrai uma página como parágrafos: [{t: texto, h: é título}] */
export async function extractPage(pdf, n) {
  const page = await pdf.getPage(n);
  const content = await page.getTextContent({ normalizeWhitespace: true });
  page.cleanup();
  const lines = [];
  let cur = null;
  for (const it of content.items) {
    if (typeof it.str !== 'string') continue;
    const tr = it.transform;
    const x = tr[4], y = tr[5];
    const h = Math.abs(it.height || Math.hypot(tr[2], tr[3])) || 10;
    const str = it.str;
    if (!cur || Math.abs(y - cur.y) > h * 0.55) {
      if (cur && cur.text.trim()) lines.push(cur);
      cur = { text: '', y, h, x0: x, x1: x, hs: [] };
    }
    if (str) {
      const gap = x - cur.x1;
      if (cur.text && !/\s$/.test(cur.text) && !/^\s/.test(str) && gap > h * 0.12) cur.text += ' ';
      cur.text += str;
      cur.x1 = Math.max(cur.x1, x + (it.width || 0));
      cur.x0 = Math.min(cur.x0, x);
      if (str.trim()) cur.hs.push(h);
    }
    if (it.hasEOL) { if (cur.text.trim()) lines.push(cur); cur = null; }
  }
  if (cur && cur.text.trim()) lines.push(cur);
  for (const l of lines) { l.text = l.text.replace(/\s+/g, ' ').trim(); l.h = median(l.hs) || l.h; }

  // Remove números de página e cabeçalhos/rodapés curtos no topo/base.
  const isFolio = (t) => /^(\d{1,4}|[ivxlcdm]{1,6}|p[áa]g(ina)?\.?\s*\d+|\d+\s*(de|of|\/)\s*\d+)$/i.test(t);
  while (lines.length && isFolio(lines[0].text)) lines.shift();
  while (lines.length && isFolio(lines[lines.length - 1].text)) lines.pop();
  if (!lines.length) return [];

  const bodyH = median(lines.map((l) => l.h));
  const gaps = [];
  for (let i = 1; i < lines.length; i++) { const g = lines[i - 1].y - lines[i].y; if (g > 0 && g < bodyH * 4) gaps.push(g); }
  const lineGap = median(gaps) || bodyH * 1.3;
  const minX = median(lines.map((l) => l.x0).sort((a, b) => a - b).slice(0, Math.max(1, Math.ceil(lines.length * 0.3))));
  const rights = lines.map((l) => l.x1).sort((a, b) => a - b);
  const maxX = rights[Math.floor(rights.length * 0.85)] || rights[rights.length - 1];

  const paras = [];
  let p = null, prev = null;
  for (const l of lines) {
    const heading = l.h > bodyH * 1.22 && l.text.length < 140;
    let brk = !p;
    if (p && prev) {
      const gap = prev.y - l.y;
      const prevShort = prev.x1 < maxX - bodyH * 2.2;
      const indent = l.x0 > minX + bodyH * 0.9;
      if (gap > lineGap * 1.45 || gap < -bodyH) brk = true;
      else if (ENDS.test(prev.text) && (prevShort || indent)) brk = true;
      else if (heading !== p.h) brk = true;
      else if (/^[•▪◦·\-–—]\s/.test(l.text) || /^\d+[.)]\s/.test(l.text)) brk = true;
    }
    if (brk) { p = { t: l.text, h: heading }; paras.push(p); }
    else if (/[A-Za-zÀ-ÿ]-$/.test(p.t) && /^[a-zà-ÿ]/.test(l.text)) p.t = p.t.slice(0, -1) + l.text;
    else p.t += ' ' + l.text;
    prev = l;
  }
  return paras.map((x) => ({ t: x.t.replace(/\s+([,.;:!?])/g, '$1').trim(), h: x.h })).filter((x) => x.t);
}

/** Divide um parágrafo em trechos de leitura (frases agrupadas, até ~max caracteres). */
export function chunkText(t, max = 240) {
  const sents = t.match(/[^.!?…]+(?:[.!?…]+["'”»)\]]*|$)\s*/g) || [t];
  const out = [];
  let buf = '';
  const pushLong = (s) => {
    // frase longa demais: quebra em vírgulas/ponto-e-vírgula, depois em espaços
    let rest = s;
    while (rest.length > max) {
      let cut = Math.max(rest.lastIndexOf(', ', max), rest.lastIndexOf('; ', max), rest.lastIndexOf(': ', max));
      if (cut < max * 0.4) cut = rest.lastIndexOf(' ', max);
      if (cut <= 0) cut = max;
      out.push(rest.slice(0, cut + 1));
      rest = rest.slice(cut + 1);
    }
    return rest;
  };
  for (const s of sents) {
    if (!s.trim()) { buf += s; continue; }
    if ((buf + s).length <= max) { buf += s; continue; }
    if (buf.trim()) out.push(buf);
    buf = s.length > max ? pushLong(s) : s;
  }
  if (buf.trim()) out.push(buf);
  return out;
}

const PT = /\b(que|não|uma|para|com|ele|ela|mais|como|mas|foi|são|está|também|isso|pelo|pela|então|você|já|muito|quando|seu|sua|dos|das|nos|nas|ao|à|é)\b/gi;
const EN = /\b(the|and|that|with|this|was|for|are|from|have|which|were|been|their|would|there|what|about|into|could|you|not|but)\b/gi;
const ES = /\b(que|una|para|con|los|las|del|por|pero|como|está|también|muy|cuando|él|ella|fue|son|y)\b/gi;
export function detectLang(text) {
  const s = text.slice(0, 20000);
  const pt = (s.match(PT) || []).length, en = (s.match(EN) || []).length, es = (s.match(ES) || []).length;
  if (en > pt * 1.2 && en > es) return 'en';
  if (es > pt * 1.15 && /\b(del|los|pero|muy|él)\b/i.test(s) && !/\b(não|você|também)\b/i.test(s)) return 'es';
  return 'pt';
}
