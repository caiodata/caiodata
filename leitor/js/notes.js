/* Anotações: destaques, notas, citações favoritas e marcadores — com o menu ao tocar no texto,
   dicionário/tradução, painel de anotações e exportação (Notion, PDF, Markdown). */
import { store } from './store.js';
import { $, $$, esc, uid, toast, modal, openSheet, sheetTabs, saveFile, loadScript, richText } from './ui.js';
import * as ai from './ai.js';
import { shareQuote } from './share.js';

const COLORS = [['yellow', 'Amarelo'], ['green', 'Verde'], ['blue', 'Azul'], ['pink', 'Rosa']];
const TYPE_LABEL = { highlight: 'Destaque', note: 'Nota', quote: 'Citação favorita', bookmark: 'Marcador' };

export const notes = {
  ctx: null, // {reader, player, status}
  bookId: null, items: [],

  async load(bookId) { this.bookId = bookId; this.items = await store.getNotes(bookId); },
  list(type) { return this.items.filter((n) => !n.del && (!type || type === 'all' || n.type === type)); },
  async add(n) {
    const item = { id: uid(), at: Date.now(), ...n };
    this.items.push(item);
    await store.saveNotes(this.bookId, this.items);
    this.decorate();
    return item;
  },
  async update(id, patch) { const n = this.items.find((x) => x.id === id); if (!n) return; Object.assign(n, patch, { at: Date.now() }); await store.saveNotes(this.bookId, this.items); this.decorate(); },
  async remove(id) { await this.update(id, { del: true }); },

  /** Pinta destaques/notas/citações nas páginas exibidas (uma seção, ou todas as já desenhadas). */
  decorate(only) {
    const secs = only ? [only] : $$('#pageText .pg');
    for (const sec of secs) {
      const page = +sec.dataset.page;
      sec.querySelectorAll('.s').forEach((s) => s.classList.remove('hl', 'hl-yellow', 'hl-green', 'hl-blue', 'hl-pink', 'has-note', 'is-quote'));
      sec.querySelectorAll('.bm').forEach((x) => x.remove());
      for (const n of this.list()) {
        if (n.page !== page) continue;
        if (n.type === 'bookmark') {
          const p = sec.querySelector(`.s[data-k="${n.para}.${n.chunk}"]`)?.closest('p');
          if (p && !p.querySelector('.bm')) p.insertAdjacentHTML('afterbegin', '<span class="bm" title="Marcador" aria-label="Marcador"></span>');
          continue;
        }
        for (const s of spansBetween(n, sec)) {
          if (n.type === 'highlight' || n.type === 'note') s.classList.add('hl', 'hl-' + (n.color || 'yellow'));
          if (n.type === 'note') s.classList.add('has-note');
          if (n.type === 'quote') s.classList.add('hl', 'is-quote');
        }
      }
    }
  },

  /* ---------- menu ao tocar no texto ---------- */
  pop: null,
  openPopover(e) {
    const { reader } = this.ctx;
    const sel = window.getSelection();
    let range = null;
    if (sel && !sel.isCollapsed && $('#pageText').contains(sel.anchorNode)) range = sel.getRangeAt(0);
    let a, b, text;
    if (range) {
      a = spanOf(range.startContainer); b = spanOf(range.endContainer);
      if (!a || !b) return false;
      if (a.closest('.pg') !== b.closest('.pg')) b = [...a.closest('.pg').querySelectorAll('.s')].pop();
      text = sel.toString().replace(/\s+/g, ' ').trim();
    } else {
      a = b = e.target.closest('.s'); if (!a) return false;
      text = a.textContent.trim();
    }
    const page = +(a.closest('.pg')?.dataset.page || reader.page);
    const [p1, c1] = a.dataset.k.split('.').map(Number), [p2, c2] = b.dataset.k.split('.').map(Number);
    const word = range ? (text.split(/\s+/).length === 1 ? text.replace(/[^\p{L}\p{M}'-]/gu, '') : '') : wordAt(e.clientX, e.clientY);
    const sentence = a.textContent.trim();
    this.pop = { page, para: p1, chunk: c1, endPara: p2, endChunk: c2, text, word, sentence };
    const existing = this.list().filter((n) => n.page === page && n.type !== 'bookmark' && inRange(n, p1, c1));
    const m = $('#pop');
    m.innerHTML = `
      ${word ? `<div class="pop-word"><b>${esc(word)}</b><span><button class="chip glass" data-pa="dict">Dicionário</button><button class="chip glass" data-pa="tr-word">Traduzir</button></span></div>` : ''}
      <div class="pop-row">
        <button class="pa" data-pa="listen"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>Ouvir daqui</button>
        ${COLORS.map(([c, l]) => `<button class="sw-c c-${c}" data-pa="hl" data-c="${c}" aria-label="Destacar em ${l}"></button>`).join('')}
      </div>
      <div class="pop-row">
        <button class="pa" data-pa="note"><svg viewBox="0 0 24 24"><path d="M4 4h16v12H8l-4 4zm3 4v2h10V8zm0 4v2h7v-2z"/></svg>Nota</button>
        <button class="pa" data-pa="quote"><svg viewBox="0 0 24 24"><path d="m12 17.3-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z"/></svg>Favoritar</button>
        <button class="pa" data-pa="share"><svg viewBox="0 0 24 24"><path d="M12 3 7 8h3.5v7h3V8H17zM5 14v6h14v-6h-2v4H7v-4z"/></svg>Story</button>
        <button class="pa" data-pa="tr"><svg viewBox="0 0 24 24"><path d="M3 5h10v2h-3.2a14 14 0 0 1-2.4 5.3l2.3 2.2-.8 1.8L6 13.6 2.8 16.8 1.4 15.4 4.6 12.2A14 14 0 0 1 2.9 9h2.2c.4 1 .9 1.9 1.4 2.6A12 12 0 0 0 7.8 7H3zm13 4h2l5 12h-2.2l-1.2-3h-5.2l-1.2 3H11zm-.8 7h3.6L16 11.6z"/></svg>Traduzir</button>
        <button class="pa" data-pa="copy"><svg viewBox="0 0 24 24"><path d="M8 3h11v13h-2V5H8zM5 7h10v14H5z"/></svg>Copiar</button>
        ${existing.length ? '<button class="pa danger" data-pa="unhl"><svg viewBox="0 0 24 24"><path d="M6 7h12l-1 14H7zm3-4h6l1 2h4v2H4V5h4z"/></svg>Remover</button>' : ''}
      </div>
      <div class="pop-out" id="popOut" hidden></div>`;
    m.hidden = false;
    placePop(m, (range || a).getBoundingClientRect ? (range || a).getBoundingClientRect() : a.getBoundingClientRect());
    return true;
  },
  closePopover() { $('#pop').hidden = true; this.pop = null; },

  async action(kind, el) {
    const p = this.pop; if (!p) return;
    const { player, reader } = this.ctx;
    const base = { page: p.page, para: p.para, chunk: p.chunk, endPara: p.endPara, endChunk: p.endChunk, text: p.text };
    const out = $('#popOut');
    if (kind === 'listen') { this.closePopover(); window.getSelection()?.removeAllRanges(); player.jump({ page: p.page, para: p.para, chunk: p.chunk }, true); return; }
    if (kind === 'hl') { await this.add({ ...base, type: 'highlight', color: el.dataset.c }); toast('Trecho destacado'); }
    if (kind === 'quote') { await this.add({ ...base, type: 'quote' }); toast('Citação salva nas favoritas'); }
    if (kind === 'unhl') { for (const n of this.list().filter((n) => n.page === p.page && n.type !== 'bookmark' && inRange(n, p.para, p.chunk))) await this.remove(n.id); toast('Anotação removida'); }
    if (kind === 'copy') { try { await navigator.clipboard.writeText(`“${p.text}” — ${reader.book.title}, p. ${p.page}`); toast('Copiado'); } catch (e) { toast('Não foi possível copiar'); } }
    if (kind === 'share') { this.closePopover(); shareQuote({ text: p.text, book: reader.book, page: p.page }); return; }
    if (kind === 'note') {
      this.closePopover();
      const r = await modal({ title: 'Nova nota', html: `<blockquote class="q">${esc(clip(p.text, 280))}</blockquote><label for="noteTx">Sua nota</label><textarea id="noteTx" rows="4" placeholder="O que esse trecho te fez pensar?"></textarea>`, actions: [{ label: 'Cancelar', value: null }, { label: 'Salvar nota', value: 'ok', primary: true }] });
      if (r === 'ok') { await this.add({ ...base, type: 'note', color: 'blue', note: $('#noteTx').value.trim() }); toast('Nota salva'); }
      return;
    }
    if (kind === 'dict' || kind === 'tr-word' || kind === 'tr') {
      out.hidden = false;
      if (!ai.aiAvailable()) { out.innerHTML = `<p class="muted">${esc(ai.NO_AI)}</p>${fallbackLinks(p, reader.book.lang)}`; return; }
      out.innerHTML = '<p class="muted">Consultando…</p>';
      const target = reader.book.lang === 'pt' ? 'en' : 'pt';
      try {
        if (kind === 'tr') {
          await ai.translate(p.text, target, ({ text }) => { out.innerHTML = `<p>${esc(text)}</p>`; });
        } else {
          const d = await ai.lookup(p.word, p.sentence, reader.book.lang || 'pt', target);
          out.innerHTML = `<div class="dict"><b>${esc(d.lemma || d.word || p.word)}</b> <i class="muted">${esc(d.pos || '')}</i>
            ${kind === 'dict' ? `<p>${esc(d.definition || '')}</p>${d.other ? `<p class="muted">Também: ${esc(d.other)}</p>` : ''}${d.example ? `<p class="muted">Ex.: ${esc(d.example)}</p>` : ''}` : ''}
            <p><span class="muted">Tradução:</span> ${esc(d.translation || '')}</p>
            ${kind === 'tr-word' && d.sentence_translation ? `<p class="muted">${esc(d.sentence_translation)}</p>` : ''}</div>`;
        }
      } catch (e) { out.innerHTML = `<p class="muted">${esc(e.code === 'no_ai' ? ai.NO_AI : ai.errText(e))}</p>`; }
      placePop($('#pop'), null);
      return;
    }
    this.closePopover();
    window.getSelection()?.removeAllRanges();
  },

  /** Marcador no ponto atual (botão ou comando de voz). */
  async bookmarkHere(note, voice) {
    const { player, reader } = this.ctx;
    const pos = player.pos;
    const paras = await reader.getPage(pos.page);
    const text = paras[pos.para]?.c[pos.chunk] || '';
    await this.add({ type: 'bookmark', page: pos.page, para: pos.para, chunk: pos.chunk, endPara: pos.para, endChunk: pos.chunk, text: text.trim(), note: note || '', voice: !!voice });
  },

  /* ---------- painel ---------- */
  async panel(tab = 'all') {
    const { reader } = this.ctx;
    const body = openSheet('Anotações');
    const counts = (t) => this.list(t).length;
    sheetTabs([['all', `Todas ${counts()}`], ['highlight', 'Destaques'], ['note', 'Notas'], ['quote', 'Citações'], ['bookmark', 'Marcadores']], tab, (t) => this.renderList(body, t));
    this.renderList(body, tab);
  },
  renderList(body, tab) {
    const { reader } = this.ctx;
    const items = this.list(tab);
    body.innerHTML = `
      <div class="exp-row">
        <button class="btn glass sm" data-ex="notion">Exportar para o Notion</button>
        <button class="btn glass sm" data-ex="pdf">Exportar PDF</button>
        <button class="btn glass sm" data-ex="md">Copiar (Markdown)</button>
      </div>
      ${items.length ? items.map((n) => `
        <div class="note-item" data-id="${esc(n.id)}">
          <div class="ni-top"><span class="ni-type t-${n.type} ${n.color ? 'c-' + esc(n.color) : ''}">${TYPE_LABEL[n.type]}${n.voice ? ' · por voz' : ''}</span><span class="muted">p. ${n.page}</span></div>
          <blockquote>${esc(clip(n.text, 400))}</blockquote>
          ${n.note ? `<p class="ni-note">${esc(n.note)}</p>` : ''}
          <div class="ni-acts">
            <button class="chip glass" data-na="go">Ir para</button>
            <button class="chip glass" data-na="edit">${n.note ? 'Editar nota' : 'Adicionar nota'}</button>
            <button class="chip glass" data-na="share">Story</button>
            <button class="chip glass danger" data-na="del">Excluir</button>
          </div>
        </div>`).join('') : `<p class="muted">Nada aqui ainda. Toque numa frase do livro para destacar, anotar ou favoritar; durante a audição, use o botão de marcador ou diga “salvar esse trecho”.</p>`}`;
    body.onclick = async (e) => {
      const ex = e.target.closest('[data-ex]');
      if (ex) return this.exportAs(ex.dataset.ex, [reader.book.id]);
      const b = e.target.closest('[data-na]'); if (!b) return;
      const id = b.closest('.note-item').dataset.id;
      const n = this.items.find((x) => x.id === id);
      if (b.dataset.na === 'go') { reader.goTo({ page: n.page, para: n.para, chunk: n.chunk }); }
      if (b.dataset.na === 'del') { await this.remove(id); this.renderList(body, tab); }
      if (b.dataset.na === 'share') shareQuote({ text: n.text, book: reader.book, page: n.page });
      if (b.dataset.na === 'edit') {
        const r = await modal({ title: 'Nota', html: `<blockquote class="q">${esc(clip(n.text, 280))}</blockquote><textarea id="noteTx" rows="4">${esc(n.note || '')}</textarea>`, actions: [{ label: 'Cancelar', value: null }, { label: 'Salvar', value: 'ok', primary: true }] });
        if (r === 'ok') { await this.update(id, { note: $('#noteTx').value.trim(), type: n.type === 'highlight' ? 'note' : n.type }); this.renderList(body, tab); }
      }
    };
  },

  /* ---------- exportação ---------- */
  async collect(bookIds) {
    const out = [];
    for (const id of bookIds) {
      const b = store.books.get(id); if (!b) continue;
      const items = id === this.bookId ? this.list() : (await store.getNotes(id)).filter((n) => !n.del);
      if (items.length) out.push({ book: b, items });
    }
    return out;
  },
  markdown(groups) {
    let md = '';
    for (const { book, items } of groups) {
      md += `# ${book.title}\n${book.author ? '*' + book.author + '*\n' : ''}\n`;
      for (const [t, title] of [['quote', 'Citações favoritas'], ['highlight', 'Destaques'], ['note', 'Notas'], ['bookmark', 'Marcadores']]) {
        const xs = items.filter((n) => n.type === t); if (!xs.length) continue;
        md += `## ${title}\n\n`;
        for (const n of xs) md += `> ${n.text.replace(/\n/g, ' ')}\n> — p. ${n.page}\n${n.note ? '\n' + n.note + '\n' : ''}\n`;
      }
    }
    return md.trim() + '\n';
  },
  async exportAs(kind, bookIds) {
    const groups = await this.collect(bookIds);
    if (!groups.length) { toast('Ainda não há anotações para exportar.'); return; }
    const title = groups.length === 1 ? `Anotações — ${groups[0].book.title}` : 'Anotações de leitura — Folha';
    const md = this.markdown(groups);
    if (kind === 'md') { try { await navigator.clipboard.writeText(md); toast('Anotações copiadas em Markdown'); } catch (e) { toast('Não foi possível copiar'); } return; }
    if (kind === 'pdf') return exportPdf(title, groups);
    if (kind === 'notion') return exportNotion(title, md);
  },
};

function clip(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n) + '…' : t; }
function spanOf(node) { const el = node.nodeType === 1 ? node : node.parentElement; return el && el.closest ? el.closest('#pageText .s') : null; }
function keyLE(p1, c1, p2, c2) { return p1 < p2 || (p1 === p2 && c1 <= c2); }
function inRange(n, p, c) { return keyLE(n.para, n.chunk, p, c) && keyLE(p, c, n.endPara ?? n.para, n.endChunk ?? n.chunk); }
function spansBetween(n, sec) {
  return [...sec.querySelectorAll('.s')].filter((s) => { const [p, c] = s.dataset.k.split('.').map(Number); return inRange(n, p, c); });
}
function wordAt(x, y) {
  let node, off;
  if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(x, y); if (c) { node = c.offsetNode; off = c.offset; } }
  else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
  if (!node || node.nodeType !== 3) return '';
  const t = node.textContent, re = /[\p{L}\p{M}'’-]/u;
  let s = off, e = off;
  while (s > 0 && re.test(t[s - 1])) s--;
  while (e < t.length && re.test(t[e])) e++;
  return t.slice(s, e).replace(/^[-'’]+|[-'’]+$/g, '');
}
function placePop(m, rect) {
  if (rect) m._rect = rect; rect = m._rect;
  const w = Math.min(380, innerWidth - 24);
  m.style.width = w + 'px';
  if (innerWidth < 600) { m.style.left = '12px'; m.style.top = ''; m.classList.add('bottom'); return; }
  m.classList.remove('bottom');
  const h = m.offsetHeight;
  let top = rect.bottom + 10;
  if (top + h > innerHeight - 170) top = Math.max(80, rect.top - h - 10);
  m.style.top = top + 'px';
  m.style.left = Math.max(12, Math.min(innerWidth - w - 12, rect.left + rect.width / 2 - w / 2)) + 'px';
}
function fallbackLinks(p, lang) {
  const q = encodeURIComponent(p.word || p.text.slice(0, 400));
  const sl = lang === 'en' ? 'en' : lang === 'es' ? 'es' : 'pt', tl = sl === 'pt' ? 'en' : 'pt';
  return `<p><a href="https://${sl === 'pt' ? 'pt' : sl}.wiktionary.org/wiki/${encodeURIComponent(p.word || '')}" target="_blank" rel="noopener">Abrir no Wikcionário</a> · <a href="https://translate.google.com/?sl=${sl}&tl=${tl}&text=${q}" target="_blank" rel="noopener">Google Tradutor</a></p>`;
}

async function exportNotion(title, md) {
  let mcp = null;
  try { mcp = window.__inArtifact ? await window.claude.use('mcp') : null; } catch (e) {}
  if (!mcp) {
    try { await navigator.clipboard.writeText(md); } catch (e) {}
    await modal({ title: 'Exportar para o Notion', html: '<p>A exportação direta funciona quando o app é aberto pelo Claude com o conector do Notion. Copiei suas anotações em Markdown: cole numa página do Notion e a formatação é mantida.</p>', actions: [{ label: 'Ok', value: 1, primary: true }] });
    return;
  }
  toast('Enviando para o Notion…', 8000);
  try {
    const r = await mcp.callTool('Notion', 'notion-create-pages', { creation_mode: 'draft', pages: [{ properties: { title }, content: md.replace(/^# .*\n/, ''), icon: '📚' }] });
    const pl = r.payload;
    const url = JSON.stringify(pl || '').match(/https:\/\/(www\.)?notion\.so\/[^"\\\s]+/);
    await modal({ title: 'Exportado para o Notion', html: `<p>Criei a página <b>${esc(title)}</b> como rascunho privado no seu Notion.</p>${url ? `<p><a href="${esc(url[0])}" target="_blank" rel="noopener">Abrir no Notion</a></p>` : ''}`, actions: [{ label: 'Ok', value: 1, primary: true }] });
  } catch (e) {
    const msg = {
      server_not_connected: 'Conecte o Notion em claude.ai → Configurações → Conectores e tente de novo.',
      needs_reauth: 'Reconecte o Notion em claude.ai → Configurações → Conectores.',
      not_in_manifest: 'Você não liberou o Notion para este app. Libere no menu de permissões do artefato.',
      approval_required: 'O Claude precisa da sua aprovação para criar a página no Notion.',
      blocked_by_policy: 'Sua organização bloqueia essa ação do Notion.',
    }[e.code] || 'O Notion não respondeu agora (a página pode ter sido criada mesmo assim — confira no Notion).';
    try { await navigator.clipboard.writeText(md); } catch (x) {}
    toast(msg + ' As anotações foram copiadas em Markdown.', 8000);
  }
}

async function exportPdf(title, groups) {
  try { if (!window.jspdf) await loadScript(new URL('../vendor/jspdf.umd.min.js', import.meta.url).href); }
  catch (e) { toast('Não foi possível gerar o PDF agora.'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'a5' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 40;
  let y = M;
  const safe = (t) => String(t || '').replace(/[^\x09\x0A\x0D\x20-\x7E -ÿ–—‘’“”…•]/g, '');
  const line = (t, size, style = 'normal', color = [30, 30, 30], gap = 4) => {
    doc.setFont('times', style); doc.setFontSize(size); doc.setTextColor(...color);
    for (const l of doc.splitTextToSize(safe(t), W - M * 2)) { if (y + size > H - M) { doc.addPage(); y = M; } doc.text(l, M, y + size); y += size * 1.3; }
    y += gap;
  };
  line(title, 18, 'bold', [20, 20, 20], 10);
  for (const { book, items } of groups) {
    if (groups.length > 1) line(book.title, 15, 'bold', [40, 60, 110], 2);
    if (book.author) line(book.author, 11, 'italic', [110, 110, 110], 8);
    for (const [t, h] of [['quote', 'Citações favoritas'], ['highlight', 'Destaques'], ['note', 'Notas'], ['bookmark', 'Marcadores']]) {
      const xs = items.filter((n) => n.type === t); if (!xs.length) continue;
      line(h, 12, 'bold', [40, 60, 110], 4);
      for (const n of xs) {
        line('“' + n.text + '”', 11, 'italic', [40, 40, 40], 0);
        line('p. ' + n.page, 9, 'normal', [130, 130, 130], n.note ? 2 : 8);
        if (n.note) line(n.note, 10.5, 'normal', [30, 30, 30], 10);
      }
    }
  }
  const blob = doc.output('blob');
  await saveFile(title.replace(/[\\/:*?"<>|]+/g, '').slice(0, 80) + '.pdf', blob, 'application/pdf');
}

/* cliques no menu */
document.addEventListener('click', (e) => {
  const b = e.target.closest('#pop [data-pa]');
  if (b) { e.stopPropagation(); notes.action(b.dataset.pa, b); }
}, true);
