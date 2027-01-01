import { store, dayKey } from './store.js';
import { chunkText, detectLang } from './pdftext.js';
import { importFile, openBookFile, ACCEPT, FORMATS_LABEL } from './docs.js';
import { importComics, renderShelf, bindShelf, viewer, bindViewer, isComicArchiveName, isImageName, resumeCloud, comicArchiveToStored, openImagePages, comicCover } from './comics.js';
import { Player, PIPER_VOICES } from './player.js';

window.__inArtifact = !!(window.claude && typeof window.claude.use === 'function');
import { $, $$, esc, uid, fmtMin, toast, modal, openSheet, closeSheet, saveFile, richText, attachPinch } from './ui.js';
import * as ai from './ai.js';
import { notes } from './notes.js';
import { study } from './study.js';
import * as habits from './habits.js';
import { ambient, SCENES, GENRE_SCENE } from './ambient.js';
import { focus } from './focus.js';
import { wake } from './wake.js';
import { initVoice, voiceAvailable, listenOnce, parse as parseVoice } from './voicecmd.js';
const NO_TEXT = 'Sem texto selecionável — não é possível ler nem ouvir esta página';
const pageLabel = (n, total, noText) => `<span class="pg-n">Página ${n}${total ? ' de ' + total : ''}</span>${noText ? '<span class="nt-badge" title="' + NO_TEXT + '"><span>Sem texto</span><span class="nt-x"> · não é possível ler esta página</span></span>' : ''}`;
const GENRES = ['Romance', 'Fantasia', 'Ficção científica', 'Suspense', 'Terror', 'Clássico', 'Poesia', 'Biografia', 'História', 'Negócios', 'Autoajuda', 'Ciência', 'Filosofia', 'Técnico', 'Infantil', 'Outro'];
const STAR = '<svg viewBox="0 0 24 24"><path d="m12 17.3-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z"/></svg>';

const THEMES = [
  { key: 'light', name: 'Claro', bg: '#fbfaf7', ink: '#1f1e1c' },
  { key: 'sepia', name: 'Sépia', bg: '#f3ead8', ink: '#3f3122' },
  { key: 'dark', name: 'Escuro', bg: '#121316', ink: '#e7e5e0' },
  { key: 'night', name: 'Noite', bg: '#17120c', ink: '#d8bf98' },
];
const FONTS = [
  { key: 'Literata', css: '"Literata",Georgia,serif' },
  { key: 'Lora', css: '"Lora",Georgia,serif' },
  { key: 'Source Serif', css: '"Source Serif 4",Georgia,serif' },
  { key: 'Georgia', css: 'Georgia,"Times New Roman",serif' },
  { key: 'Atkinson', css: '"Atkinson Hyperlegible",Verdana,sans-serif' },
  { key: 'Inter', css: '"Inter",system-ui,sans-serif' },
];
const DEF = { theme: null, fs: 20, font: 'Literata', lh: 1.7, mw: 36, align: 'left', dim: 0, engine: null, voices: {}, rate: 1, sort: 'recent', zoom: 1 };
const S = () => ({ ...DEF, ...store.settings });
/** Brilho do conteúdo: 0,4 a 1,6 (1 = normal). Converte o ajuste antigo "dim". */
function brightness() { const s = store.settings; const b = s.bright != null ? +s.bright : 1 - (+s.dim || 0); return Math.max(0.4, Math.min(1.6, b || 1)); }

/* ---------------- tema e tipografia ---------------- */
function applyLook() {
  const s = S();
  const theme = s.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const root = document.documentElement;
  root.dataset.readerTheme = theme;
  const t = THEMES.find((x) => x.key === theme);
  $('meta[name=theme-color]').content = t.bg;
  root.style.setProperty('--fs', s.fs + 'px');
  root.style.setProperty('--lh', s.lh);
  root.style.setProperty('--mw', s.mw + 'em');
  root.style.setProperty('--align', s.align);
  root.style.setProperty('--read-font', (FONTS.find((f) => f.key === s.font) || FONTS[0]).css);
  // brilho: abaixo de 100% escurece por cima; acima de 100% clareia o conteúdo (texto, fundo e imagens)
  const br = brightness();
  $('#dimLayer').style.opacity = br < 1 ? String(Math.round((1 - br) * 100) / 100) : '0';
  $('#rScroll').style.filter = br > 1.001 ? `brightness(${br})` : '';
  $('#brightOut').textContent = Math.round(br * 100) + '%';
  $('#awakeChk').checked = $('#awakeChk2').checked = s.keepAwake !== false;
  $('#fsOut').textContent = reader.mode === 'pdf' ? Math.round(s.zoom * 100) + '%' : s.fs;
  try { zoom.label(); } catch (e) { /* ainda iniciando */ }
  $('#lhRange').value = s.lh; $('#mwRange').value = s.mw; $('#dimRange').value = br;
  const fl = s.flow || 'swipe';
  $$('#flowSeg [data-flow]').forEach((b) => b.classList.toggle('active', b.dataset.flow === fl));
  $('#flowHint').textContent = { arrows: 'Use as setas, os botões ou o teclado.', swipe: 'Arraste a página para os lados (dedo ou mouse), como num Kindle.', scroll: 'Role para baixo: as páginas vêm uma depois da outra.' }[fl];
  $('#alLeft').classList.toggle('active', s.align === 'left'); $('#alJust').classList.toggle('active', s.align === 'justify');
  for (const id of ['#themePick', '#themePick2']) {
    $(id).innerHTML = THEMES.map((x) => `<button data-theme-key="${x.key}" class="${x.key === theme ? 'active' : ''}"><span class="sw" style="background:${x.bg};color:${x.ink}">Aa</span>${x.name}</button>`).join('');
  }
  $('#fontPick').innerHTML = FONTS.map((f) => `<button data-font="${esc(f.key)}" style="font-family:${esc(f.css)}" class="${f.key === s.font ? 'active' : ''}">${esc(f.key)}</button>`).join('');
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-theme-key]'); if (t) { store.saveSettings({ theme: t.dataset.themeKey }); applyLook(); }
  const f = e.target.closest('[data-font]'); if (f) { store.saveSettings({ font: f.dataset.font }); applyLook(); }
});

/* ---------------- rotas ---------------- */
let curView = null;
function route() {
  const h = (location.hash || '#biblioteca').slice(1);
  const isBook = h.startsWith('livro-'), isComic = h.startsWith('hq-');
  if (isBook && store.books.get(h.slice(6))?.kind === 'comic') { location.replace('#hq-' + h.slice(6)); return; }
  const view = isBook ? 'leitor' : isComic ? 'hq' : ['biblioteca', 'quadrinhos', 'descobrir', 'metricas', 'ajustes'].includes(h) ? h : 'biblioteca';
  for (const v of $$('.view')) v.hidden = v.id !== 'view-' + view;
  for (const a of $$('[data-view]')) a.classList.toggle('active', a.dataset.view === view);
  if (curView === 'leitor' && view !== 'leitor') reader.leave();
  if (curView === 'hq' && view !== 'hq') viewer.close();
  curView = view;
  document.body.classList.toggle('in-reader', view === 'leitor');
  document.body.classList.toggle('in-comic', view === 'hq');
  for (const a of $$('[data-view]')) a.classList.toggle('active', a.dataset.view === (view === 'hq' ? 'quadrinhos' : view));
  if (view === 'biblioteca') renderLibrary();
  if (view === 'metricas') renderStats();
  if (view === 'ajustes') renderSettings();
  if (view === 'descobrir') renderDiscover();
  if (view === 'quadrinhos') renderShelf();
  if (view !== 'leitor') { closeSheet(); notes.closePopover?.(); if (focus.on) focus.exit(); }
  if (isBook) reader.open(h.slice(6));
  if (isComic) viewer.open(h.slice(3));
  syncWake();
  if (!isBook && !isComic) { document.body.style.overflow = ''; window.scrollTo(0, 0); }
}
window.addEventListener('hashchange', route);

/* ---------------- biblioteca ---------------- */
let filter = 'all', query = '';
const pct = (b) => { if (b.finished) return 100; const pg = b.progress?.page || 1; if (!b.pages || (pg <= 1 && !b.progress?.para)) return 0; return Math.min(100, Math.round(pg / b.pages * 100)); };
const coverColor = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return `linear-gradient(160deg,hsl(${h} 35% 38%),hsl(${(h + 30) % 360} 40% 24%))`; };
function coverHtml(b) {
  return b.cover ? `<img src="${esc(b.cover)}" alt="" loading="lazy">` :
    `<div class="fallback" style="background:${coverColor(b.title || 'x')}"><span>${esc(b.title)}</span><small>${esc(b.author || '')}</small></div>`;
}
function bookStatus(b) { return b.finished ? 'done' : (b.progress && (b.progress.page > 1 || b.progress.para > 0)) ? 'reading' : 'unread'; }

function renderLibrary() {
  const s = S();
  $('#sortSel').value = s.sort;
  const all = [...store.books.values()].filter((b) => b.kind !== 'comic');
  let list = all.filter((b) => {
    if (query && !((b.title || '') + ' ' + (b.author || '')).toLowerCase().includes(query)) return false;
    if (filter === 'fav') return b.fav;
    if (filter !== 'all') return bookStatus(b) === filter;
    return true;
  });
  const by = {
    recent: (a, b) => (b.lastOpenedAt || b.addedAt || 0) - (a.lastOpenedAt || a.addedAt || 0),
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
    title: (a, b) => (a.title || '').localeCompare(b.title || '', 'pt'),
    progress: (a, b) => pct(b) - pct(a),
    pages: (a, b) => (b.pages || 0) - (a.pages || 0),
  }[s.sort] || (() => 0);
  list.sort(by);
  const totalPages = all.reduce((n, b) => n + (b.pages || 0), 0);
  $('#libSummary').textContent = all.length ? `${all.length} ${all.length === 1 ? 'livro' : 'livros'} · ${totalPages.toLocaleString('pt-BR')} páginas no total` : 'Seus livros, prontos para ler ou ouvir.';
  $('#libEmpty').hidden = all.length > 0;
  { const gp = habits.goalProgress(), g = habits.goal(); $('#goalChip').innerHTML = `${habits.ringSvg(gp.pct, 40, 5)}<span><b>${gp.done}/${gp.target} ${g.type === 'pages' ? 'pág.' : 'min'}</b>${gp.met ? 'Meta cumprida' : 'Meta de hoje'} · ${habits.streak()} ${habits.streak() === 1 ? 'dia seguido' : 'dias seguidos'}</span>`; }
  $('.lib-tools').hidden = all.length === 0;

  // continuar de onde parou
  const cont = all.filter((b) => !b.finished && b.lastOpenedAt).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0];
  const cc = $('#continueCard');
  if (cont && !query && filter === 'all') {
    const playingThis = reader.book && reader.book.id === cont.id && (player.state === 'playing' || player.state === 'loading');
    cc.innerHTML = `<div class="continue glass-sheet">
      <div class="cv">${coverHtml(cont)}</div>
      <div><div class="k">Continuar ${playingThis ? '· tocando agora' : ''}</div><h2>${esc(cont.title)}</h2>
        <div class="meter"><i style="width:${pct(cont)}%"></i></div>
        <div class="k" style="margin-top:6px">Página ${cont.progress?.page || 1} de ${cont.pages} · ${pct(cont)}%</div></div>
      <div class="acts">
        <a class="btn glass" href="#livro-${esc(cont.id)}"><span>Ler</span></a>
        <button class="btn glass primary" data-listen="${esc(cont.id)}">${playingThis ? '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg><span>Pausar</span>' : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg><span>Ouvir</span>'}</button>
      </div></div>`;
  } else cc.innerHTML = '';

  $('#bookGrid').innerHTML = list.map((b) => {
    const st = bookStatus(b);
    return `<div class="book" data-id="${esc(b.id)}" tabindex="0" role="button" aria-label="${esc(b.title)}">
      <div class="cover">${coverHtml(b)}
        ${st === 'done' ? '<span class="badge glass">Concluído</span>' : b.format === 'images' ? '<span class="badge glass">HQ</span>' : !b.hasText ? '<span class="badge glass">Sem texto</span>' : ''}
        <button class="more icon-btn glass" data-menu="${esc(b.id)}" aria-label="Opções"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>
      </div>
      ${b.fav ? '<svg class="fav" viewBox="0 0 24 24"><path d="m12 17.3-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z"/></svg>' : ''}
      <div class="t">${esc(b.title)}</div>
      <div class="meter"><i style="width:${st === 'done' ? 100 : pct(b)}%"></i></div>
      <div class="m"><span>${esc(b.author || '')}</span><span>${b.pages} pág.</span></div>
    </div>`;
  }).join('') || (all.length ? '<p class="muted">Nenhum livro corresponde ao filtro.</p>' : '');
}

$('#search').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); renderLibrary(); });
$('#filterChips').addEventListener('click', (e) => { const c = e.target.closest('[data-filter]'); if (!c) return; filter = c.dataset.filter; $$('.chip').forEach((x) => x.classList.toggle('active', x === c)); renderLibrary(); });
$('#sortSel').addEventListener('change', (e) => { store.saveSettings({ sort: e.target.value }); renderLibrary(); });
$('#view-biblioteca').addEventListener('click', async (e) => {
  const m = e.target.closest('[data-menu]');
  if (m) { e.stopPropagation(); return bookMenu(m.dataset.menu); }
  const l = e.target.closest('[data-listen]');
  if (l) {
    if (reader.book && reader.book.id === l.dataset.listen) { player.toggle(); setTimeout(renderLibrary, 100); return; }
    location.hash = '#livro-' + l.dataset.listen; reader.autoplay = true; return;
  }
  const b = e.target.closest('.book'); if (b) location.hash = '#livro-' + b.dataset.id;
});
$('#bookGrid').addEventListener('keydown', (e) => { const b = e.target.closest('.book'); if (b && (e.key === 'Enter' || e.key === ' ') && e.target === b) { e.preventDefault(); location.hash = '#livro-' + b.dataset.id; } });

async function bookMenu(id) {
  const b = store.books.get(id); if (!b) return;
  const v = await modal({
    title: b.title,
    html: `<p class="muted" style="margin-top:-6px">${b.pages} páginas · ${(b.size / 1048576).toFixed(1)} MB · ${b.assetId ? 'salvo na nuvem' : 'salvo neste aparelho'}</p>
      <div class="menu-list">
        <button class="btn glass" data-v="open">Abrir</button>
        <button class="btn glass" data-v="edit">Editar título, autor e gênero</button>
        <button class="btn glass" data-v="rate">${b.rating ? 'Sua nota: ' + '★'.repeat(b.rating) : 'Avaliar livro'}</button>
        <button class="btn glass" data-v="sample">Amostra: 1º capítulo</button>
        <button class="btn glass" data-v="notes">Anotações (PDF / Markdown)</button>
        <button class="btn glass" data-v="fav">${b.fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}</button>
        <button class="btn glass" data-v="done">${b.finished ? 'Marcar como não concluído' : 'Marcar como concluído'}</button>
        <button class="btn glass" data-v="reset">Recomeçar do início</button>
        <button class="btn glass danger" data-v="del">Excluir da biblioteca</button>
      </div>`,
    actions: [{ label: 'Fechar', value: null }],
  });
  if (v === 'open') location.hash = '#livro-' + id;
  if (v === 'fav') { b.fav = !b.fav; await store.saveBook(b); }
  if (v === 'done') { b.finished = !b.finished; b.finishedAt = b.finished ? Date.now() : null; await store.saveBook(b); if (b.finished) rateBook(b); }
  if (v === 'rate') await rateBook(b);
  if (v === 'sample') openSample(b.id, 'read');
  if (v === 'notes') exportMenu([b.id]);
  if (v === 'reset') { b.progress = { page: 1, para: 0, chunk: 0, at: Date.now() }; b.finished = false; await store.saveBook(b); }
  if (v === 'edit') {
    const r = await modal({ title: 'Editar livro', html: `<label for="edT">Título</label><input type="text" id="edT" value="${esc(b.title)}"><label for="edA">Autor</label><input type="text" id="edA" value="${esc(b.author || '')}"><label for="edG">Gênero</label><select id="edG" class="glass select" style="width:100%"><option value="">Sem gênero</option>${GENRES.map((g) => `<option ${g === b.genre ? 'selected' : ''}>${g}</option>`).join('')}</select>`, actions: [{ label: 'Cancelar', value: null }, { label: 'Salvar', value: 'ok', primary: true }] });
    if (r === 'ok') { b.title = $('#edT').value.trim() || b.title; b.author = $('#edA').value.trim(); b.genre = $('#edG').value || null; await store.saveBook(b); }
  }
  if (v === 'del') {
    const ok = await modal({ title: 'Excluir livro?', html: `<p>“${esc(b.title)}” sai da biblioteca${b.assetId ? ' e da nuvem' : ''}. As métricas já registradas continuam.</p>`, actions: [{ label: 'Cancelar', value: null }, { label: 'Excluir', value: 'ok', danger: true }] });
    if (ok === 'ok') { if (reader.book?.id === id) { player.stop(); reader.book = null; } await store.deleteBook(id); toast('Livro excluído'); }
  }
  renderLibrary();
}

/* ---------------- importação ---------------- */
$('#fileInput').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if (curView !== 'biblioteca' || !e.dataTransfer?.types?.includes('Files')) return; dragDepth++; $('#dropHint').hidden = false; });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropHint').hidden = true; } });
window.addEventListener('dragover', (e) => { if (curView === 'biblioteca') e.preventDefault(); });
window.addEventListener('drop', (e) => { if (curView !== 'biblioteca') return; e.preventDefault(); dragDepth = 0; $('#dropHint').hidden = true; importFiles([...e.dataTransfer.files]); });

async function importFiles(files) {
  if (!files.length) return;
  // imagens soltas vão para a estante de HQs; CBR/CBZ/CB7/CBT adicionados aqui abrem no leitor de livros
  const comicFiles = files.filter((f) => isImageName(f.name));
  if (comicFiles.length) {
    files = files.filter((f) => !comicFiles.includes(f));
    const n = await runComicImport(comicFiles);
    if (n) toast(n === 1 ? 'Quadrinho adicionado na estante de Quadrinhos' : `${n} quadrinhos adicionados na estante de Quadrinhos`, 4500);
    if (!files.length) return;
  }
  const box = $('#importBox'), bar = $('#ibBar'); box.hidden = false;
  let added = 0, comicsAdded = 0;
  for (const [i, f] of files.entries()) {
    $('#ibTitle').textContent = `Importando ${i + 1} de ${files.length}: ${f.name}`;
    bar.style.width = '8%';
    try {
      bar.style.width = '25%';
      const r = isComicArchiveName(f.name) ? await importImageBook(f, () => { $('#ibTitle').textContent = `Convertendo ${f.name}…`; }) : await importFile(f);
      bar.style.width = '75%';
      const b = { id: uid(), title: r.title, author: r.author, pages: r.pages, cover: r.cover, size: f.size, format: r.kind === 'pdf' ? 'pdf' : r.kind === 'images' ? 'images' : 'text', srcType: (f.name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '', addedAt: Date.now(), lastOpenedAt: 0, progress: { page: 1, para: 0, chunk: 0, at: 0 }, hasText: r.hasText, lang: r.lang || detectLang(r.sample || ''), fav: false, finished: false };
      await store.saveBook(b);
      const where = await store.putFile(b, r.blob);
      bar.style.width = '100%';
      const sample = r.sample;
      if (ai.aiAvailable() && b.hasText) ai.classify(b.title, b.author, sample).then((x) => { if (x && GENRES.includes(x.genre)) { b.genre = x.genre; store.saveBook(b); if (curView === 'biblioteca') renderLibrary(); } }).catch(() => {});
      added++;
      if (where === 'local:too_large') toast(`“${b.title}” tem mais de 20 MB: ficou salvo só neste aparelho.`, 5000);
      else if (b.format === 'images') {}
      else if (!b.hasText) toast(`“${b.title}” parece ser digitalizado (sem texto). Dá para ver no modo Original, mas não ouvir.`, 6000);
    } catch (err) {
      if (err && err.comic) { // ZIP de imagens: é um quadrinho
        const n = await runComicImport([f], true);
        if (n) { comicsAdded += n; toast('Este ZIP tem imagens: foi adicionado em Quadrinhos.', 4500); }
        continue;
      }
      console.error(err);
      const why = /password/i.test(err?.name + err?.message) ? ' (PDF protegido por senha)' : err?.message && !/^(TypeError|RangeError)/.test(err.name) ? ': ' + err.message : '';
      toast(`Não foi possível abrir ${f.name}${why}`, 7000);
    }
    renderLibrary();
  }
  box.hidden = true;
  if (added) toast((added === 1 ? 'Livro adicionado à biblioteca' : `${added} livros adicionados`) + (comicsAdded ? ` · ${comicsAdded === 1 ? '1 quadrinho' : comicsAdded + ' quadrinhos'} em Quadrinhos` : ''));
  else if (comicsAdded) toast(comicsAdded === 1 ? 'Quadrinho adicionado na estante de Quadrinhos' : `${comicsAdded} quadrinhos adicionados na estante de Quadrinhos`, 4500);
}

/** CBR/CBZ/CB7/CBT como livro: páginas-imagem no leitor de livros (zoom, tela cheia, modos de passar página). */
async function importImageBook(f, onStage) {
  const st = await comicArchiveToStored(f, f.name, onStage);
  const arch = await openImagePages(st.blob);
  try {
    const info = arch.info || {};
    const base = f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim();
    const title = info.title && info.series ? info.title : info.series ? info.series + (info.number ? ' #' + info.number : '') : base;
    const cover = await comicCover(await arch.page(info.coverIndex || 0)).catch(() => null);
    return { kind: 'images', title: title.slice(0, 200), author: [info.writer, info.artist].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' e ').slice(0, 120), cover, pages: arch.n, sample: '', hasText: false, lang: 'pt', blob: st.blob };
  } finally { arch.destroy && arch.destroy(); }
}

/* ---------------- quadrinhos ---------------- */
async function runComicImport(files, nested) {
  const box = $('#importBox'), bar = $('#ibBar'); box.hidden = false;
  const n = await importComics(files, { onProgress: (i, total, name) => { $('#ibTitle').textContent = `Importando quadrinho ${i + 1} de ${total}: ${name}`; bar.style.width = Math.round((i + 0.5) / total * 100) + '%'; } });
  if (!nested) box.hidden = true;
  if (curView === 'quadrinhos') renderShelf();
  return n;
}
$('#hqInput').addEventListener('change', async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  const n = await runComicImport(files);
  if (n) toast(n === 1 ? 'Quadrinho adicionado' : `${n} quadrinhos adicionados`);
});
bindShelf({ afterChange: () => {} });
bindViewer({ onBack: () => { location.hash = '#quadrinhos'; }, onAwakeChange: () => { applyLook(); syncWake(); } });
{
  let depth = 0;
  window.addEventListener('dragenter', (e) => { if (curView !== 'quadrinhos' || !e.dataTransfer?.types?.includes('Files')) return; depth++; $('#hqDrop').hidden = false; });
  window.addEventListener('dragleave', () => { if (curView !== 'quadrinhos') return; if (--depth <= 0) { depth = 0; $('#hqDrop').hidden = true; } });
  window.addEventListener('dragover', (e) => { if (curView === 'quadrinhos') e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    if (curView !== 'quadrinhos') return;
    e.preventDefault(); depth = 0; $('#hqDrop').hidden = true;
    const n = await runComicImport([...e.dataTransfer.files]);
    if (n) toast(n === 1 ? 'Quadrinho adicionado' : `${n} quadrinhos adicionados`);
  });
}

/* ---------------- leitor ---------------- */
const player = new Player({
  getPage: (n) => reader.getPage(n),
  pageCount: () => reader.doc ? reader.doc.numPages : 0,
  audio: $('#audioEl'), keepAlive: $('#keepAlive'),
});

const reader = {
  book: null, pdf: null, page: 1, mode: 'text', cache: {}, pending: {}, autoplay: false,
  pageShownAt: 0, lastActivity: Date.now(), textDirty: false,

  async open(id) {
    const b = store.books.get(id);
    if (b && b.kind === 'comic') { location.replace('#hq-' + id); return; }
    if (!b) { if (store.books.size || !store._booting) { toast('Livro não encontrado'); location.hash = '#biblioteca'; } return; }
    document.body.style.overflow = 'hidden';
    if (this.book && this.book.id === id && this.doc) { this.show(this.page); this.updateMeta(); return; }
    player.stop();
    if (this.doc) { this.doc.destroy(); this.doc = null; }
    this.book = b; this.cache = {}; this.pending = {};
    $('#rTitle').textContent = b.title; $('#rMeta').textContent = 'Abrindo…';
    $('#pageText').innerHTML = '<p class="notext">Abrindo o livro…</p>';
    try {
      const blob = await store.getFile(b);
      if (!blob) throw new Error('O arquivo deste livro não está neste aparelho. Abra-o no aparelho onde foi adicionado' + (store.cloudOn ? '' : ' ou use a versão na nuvem') + '.');
      this.doc = await openBookFile(blob, b);
      $('.reader-top .seg').hidden = this.doc.kind !== 'pdf' || !!this.doc.imagesOnly;
      const saved = await store.getText(b.id);
      if (saved && saved.pages) this.cache = saved.pages;
    } catch (err) {
      $('#pageText').innerHTML = `<p class="notext">${esc(err.message || 'Não foi possível abrir este PDF.')}</p>`;
      $('#rMeta').textContent = '';
      return;
    }
    if (this.book !== b) return;
    b.lastOpenedAt = Date.now();
    store.saveBook(b, { soon: true });
    player.lang = b.lang || 'pt';
    syncVoicePrefs();
    const pos = b.progress || { page: 1, para: 0, chunk: 0 };
    player.pos = { page: pos.page || 1, para: pos.para || 0, chunk: pos.chunk || 0 };
    this.setMode(this.doc.kind !== 'pdf' ? 'text' : b.hasText === false ? 'pdf' : (S().lastMode === 'pdf' ? 'pdf' : 'text'), true);
    $('#pgSlider').max = this.doc.numPages;
    if (b.pages !== this.doc.numPages) { b.pages = this.doc.numPages; store.saveBook(b, { soon: true }); }
    await notes.load(b.id);
    this.allowAhead = false;
    await this.show(player.pos.page);
    this.goTo(player.pos, true);
    this.updateMeta();
    if (S().ambientAuto && b.genre && GENRE_SCENE[b.genre] && ambient.scene) ambient.play(GENRE_SCENE[b.genre]);
    player.setMeta({ title: b.title, author: b.author, cover: b.cover, page: player.pos.page });
    this.extractAll(b);
    if (this.autoplay) { this.autoplay = false; player.play(); }
  },
  leave() { hud.reset(); document.body.style.overflow = ''; $('#typePanel').hidden = true; closeMenus(); notes.closePopover(); this.sampleEnd = null; this.flushRead(); },
  /** Vai até um trecho e o destaca brevemente (sincroniza leitura ↔ áudio). */
  async goTo(pos, quiet) {
    if (pos.page !== this.page || this.flow() === 'scroll') await this.show(pos.page);
    if (player.state === 'idle' || player.state === 'paused') { if (player.state === 'paused') player.stop(); player.pos = { ...pos }; }
    const sec = this.pageEl(pos.page); if (sec) await this.fillSection(sec, pos.page);
    const s = sec && sec.querySelector(`.s[data-k="${pos.para}.${pos.chunk}"]`);
    if (s && this.mode === 'text' && (pos.para || pos.chunk || !quiet)) { s.scrollIntoView({ block: 'center' }); s.classList.add('flash'); setTimeout(() => s.classList.remove('flash'), 1600); }
    closeSheet();
  },
  furthest() { return Math.max(this.book?.furthest || 1, this.page || 1, player.pos.page || 1); },

  async getPage(n) {
    if (!this.doc || n < 1 || n > this.doc.numPages) return [];
    if (this.cache[n]) return this.cache[n];
    if (!this.pending[n]) {
      const doc = this.doc, bookId = this.book.id;
      this.pending[n] = doc.paras(n).then((paras) => {
        const out = paras.map((p) => ({ t: p.t, h: p.h, c: chunkText(p.t) }));
        if (this.book && this.book.id === bookId) { this.cache[n] = out; this.saveTextSoon(); }
        return out;
      }).catch(() => []).finally(() => { delete this.pending[n]; });
    }
    return this.pending[n];
  },
  saveTextSoon() {
    clearTimeout(this.textT);
    const id = this.book.id;
    this.textT = setTimeout(() => store.putText(id, { pages: this.cache }), 3000);
  },
  async extractAll(b) {
    // extrai o livro inteiro em segundo plano para navegação e leitura sem esperas
    for (let n = 1; this.doc && this.book === b && n <= this.doc.numPages; n++) {
      if (!this.cache[n]) { await this.getPage(n); await new Promise((r) => setTimeout(r, 15)); }
    }
  },

  /* ---------- modos de passar página: 'arrows' (setas), 'swipe' (arrastar com animação), 'scroll' (rolagem vertical) ---------- */
  flow() { return this.sampleEnd && S().flow === 'scroll' ? 'swipe' : (S().flow || 'swipe'); },
  pageEl(n) { return $(`#pageText .pg[data-page="${n}"]`); },

  setMode(m, silent) {
    this.mode = m;
    $('#modeText').classList.toggle('active', m === 'text'); $('#modeText').setAttribute('aria-pressed', m === 'text');
    $('#modePdf').classList.toggle('active', m === 'pdf'); $('#modePdf').setAttribute('aria-pressed', m === 'pdf');
    $('#pageText').hidden = false; $('#pagePdf').hidden = true;
    $('#pageText').classList.toggle('img-mode', m === 'pdf');
    if (!silent) { store.saveSettings({ lastMode: m }); this.rerender(); }
    applyLook();
  },
  setFlow(f) { store.saveSettings({ flow: f }); applyLook(); this.rerender(); },
  /** Redesenha mantendo a página atual (troca de modo, zoom, tamanho de tela). */
  rerender() { if (!this.doc) return; this.built = false; this.show(this.page, { force: true }); },

  updatePageUI(n, noText) {
    const N = this.doc.numPages;
    this.noText = noText;
    $('#pgSlider').value = n;
    $('#pgNow').innerHTML = pageLabel(n, N, noText && !this.doc.imagesOnly);
    const left = N - n;
    $('#pgLeft').textContent = left ? `${left} ${left === 1 ? 'página restante' : 'páginas restantes'}` : 'Última página';
    $('#pgLabel').textContent = `${n} / ${N}`;
    if (document.body.classList.contains('hud-off')) hud.page();
    $('#pgPrev').disabled = n <= 1; $('#pgNext').disabled = n >= N;
  },
  /** Chamado sempre que a página "atual" muda (por seta, arraste, rolagem ou pela voz). */
  setCurrent(n, noText) {
    if (n !== this.page) this.countPage();
    this.page = n; this.pageShownAt = Date.now();
    this.updatePageUI(n, noText);
    if ((player.state === 'idle' || player.state === 'paused') && player.pos.page !== n) player.pos = { page: n, para: 0, chunk: 0 };
    clearTimeout(this.progT); this.progT = setTimeout(() => this.saveProgress(), 600);
    if (n === this.doc.numPages && this.book && !this.book.finished && !this.sampleEnd) { this.book.finished = true; this.book.finishedAt = Date.now(); store.saveBook(this.book, { soon: true }); }
  },

  /** Preenche a seção de uma página: texto, ou a imagem original (modo Original ou página sem texto). */
  async fillSection(sec, n) {
    if (!sec || sec.dataset.filled === '1' || sec.dataset.filling === '1') return;
    sec.dataset.filling = '1';
    const paras = await this.getPage(n);
    const noText = this.doc.kind === 'pdf' && (this.book?.hasText === false || !paras.length);
    const badge = noText && !this.doc.imagesOnly; // livro de imagens (HQ): sem o aviso de "não é possível ler"
    const scroller = $('#rScroll'), top = scroller.getBoundingClientRect().top;
    const above = sec.getBoundingClientRect().top < top + 70, before = sec.offsetHeight;
    let html = `<div class="pg-num">${pageLabel(n, 0, badge)}</div>`;
    const asImage = this.doc.kind === 'pdf' && (this.mode === 'pdf' || noText);
    if (asImage) html += `<div class="page-img"><canvas aria-label="Página ${n} original"></canvas></div>` + (badge && this.mode === 'text' ? '<p class="notext sm">Esta página é uma imagem (ou está em branco). A leitura em voz alta pula para a próxima página com texto.</p>' : '');
    else html += paras.map((p, i) => `<p class="${p.h ? 'h' : ''}">${p.c.map((c, j) => `<span class="s" data-k="${i}.${j}">${esc(c)}</span>`).join('')}</p>`).join('');
    sec.innerHTML = html;
    sec.dataset.filled = '1'; sec.dataset.notext = noText ? '1' : ''; delete sec.dataset.filling;
    sec.classList.remove('ph');
    if (asImage) {
      const box = $('#pageText');
      const base = this.mode === 'pdf' ? Math.min(scroller.clientWidth - 36, 980) * S().zoom : Math.min(box.clientWidth || scroller.clientWidth - 36, 900) * (S().zoom || 1);
      const c = sec.querySelector('canvas');
      // reserva o espaço antes de desenhar, para a rolagem não pular
      try { const ar = await this.doc.aspect(n); c.style.width = Math.max(200, base) + 'px'; c.style.aspectRatio = String(ar); } catch (e) {}
      this.doc.renderPage(n, c, Math.max(200, base)).catch(() => {});
    }
    sec.style.minHeight = '';
    if (above) scroller.scrollTop += sec.offsetHeight - before;
    notes.decorate(sec);
    if (player.pos.page === n) this.highlight(false);
  },

  async show(n, { dir = 0, force = false } = {}) {
    if (!this.doc) return;
    const N = this.sampleEnd ? Math.min(this.doc.numPages, this.sampleEnd + 1) : this.doc.numPages;
    n = Math.max(1, Math.min(this.doc.numPages, n));
    const flow = this.flow();
    $('#rScroll').dataset.flow = flow;
    if (flow === 'scroll') {
      if (!this.built || force) this.buildScroll(N);
      const paras = await this.getPage(n);
      this.setCurrent(n, this.book?.hasText === false || !paras.length);
      await this.scrollToPage(n);
      return;
    }
    this.built = false; this.teardownScroll();
    const paras = await this.getPage(n);
    this.setCurrent(n, this.book?.hasText === false || !paras.length);
    if (this.page !== n) return;
    const el = $('#pageText');
    if (this.sampleEnd && n > this.sampleEnd) {
      el.innerHTML = `<div class="notext"><h2>Fim da amostra</h2><p>Gostou? Continue lendo de onde parou.</p><button class="btn glass primary" id="sampleExit">Continuar o livro</button></div>`;
    } else {
      el.innerHTML = (this.sampleEnd ? `<div class="sample-banner glass-sheet"><span>Amostra grátis · 1º capítulo (até a p. ${this.sampleEnd})</span><button class="chip glass" id="sampleExit">Ler o livro todo</button></div>` : '') + `<section class="pg" data-page="${n}"></section>`;
      await this.fillSection(this.pageEl(n), n);
    }
    $('#rScroll').scrollTop = 0;
    $('#rScroll').scrollLeft = 0;
    this.highlight(false);
    zoom.wide();
    zoom.label();
  },

  /** Seta, botão, teclado: no modo "deslizar" a troca é animada. */
  async turn(dir) {
    const n = this.page + dir, N = this.doc ? this.doc.numPages : 0;
    if (!this.doc || this.turning) return;
    if (this.flow() === 'scroll') return this.show(Math.max(1, Math.min(N, n)));
    if (n < 1 || n > N) return this.bounce(dir);
    if (this.flow() !== 'swipe' || matchMedia('(prefers-reduced-motion: reduce)').matches) return this.show(n);
    await this.slide(dir, 0);
  },
  /** Animação estilo Kindle: a página atual sai, a próxima entra do outro lado. */
  async slide(dir, fromX) {
    this.turning = true;
    const stage = $('#pageText'), w = $('#rScroll').clientWidth;
    const go = (x, ms, op) => new Promise((res) => {
      stage.style.transition = `transform ${ms}ms cubic-bezier(.22,.7,.25,1), opacity ${ms}ms`;
      stage.style.transform = `translateX(${x}px)`; stage.style.opacity = op;
      setTimeout(res, ms + 20);
    });
    stage.style.transition = 'none'; stage.style.transform = `translateX(${fromX}px)`;
    await go(-dir * w, Math.max(120, 230 * (1 - Math.abs(fromX) / w)), .35);
    await this.show(this.page + dir, { dir });
    stage.style.transition = 'none'; stage.style.transform = `translateX(${dir * w * 0.6}px)`; stage.style.opacity = .35;
    void stage.offsetWidth;
    await go(0, 240, 1);
    stage.style.transition = ''; stage.style.transform = ''; stage.style.opacity = '';
    this.turning = false;
  },
  async bounce(dir) {
    const stage = $('#pageText');
    stage.style.transition = 'transform 140ms'; stage.style.transform = `translateX(${-dir * 24}px)`;
    await new Promise((r) => setTimeout(r, 150));
    stage.style.transform = ''; setTimeout(() => (stage.style.transition = ''), 160);
    toast(dir > 0 ? 'Esta é a última página.' : 'Esta é a primeira página.', 1800);
  },

  /* ---------- rolagem vertical contínua ---------- */
  estHeight(n) {
    const box = $('#pageText'), w = box.clientWidth || 600;
    if (this.mode === 'pdf' || this.book?.hasText === false || (this.cache[n] && !this.cache[n].length)) return Math.round((this.mode === 'pdf' ? Math.min($('#rScroll').clientWidth - 36, 980) * S().zoom : Math.min(w, 900)) * 1.45) + 60;
    const s = S(), chars = this.cache[n] ? this.cache[n].reduce((a, x) => a + x.t.length, 0) : 1800;
    const cpl = Math.max(20, w / (s.fs * 0.5));
    return Math.round((chars / cpl + (this.cache[n] ? this.cache[n].length : 6) * 0.9) * s.fs * s.lh) + 70;
  },
  buildScroll(N) {
    this.teardownScroll();
    const el = $('#pageText');
    el.innerHTML = Array.from({ length: N }, (_, i) => `<section class="pg ph" data-page="${i + 1}" style="min-height:${this.estHeight(i + 1)}px"></section>`).join('') +
      (this.sampleEnd ? `<div class="notext"><h2>Fim da amostra</h2><button class="btn glass primary" id="sampleExit">Continuar o livro</button></div>` : '');
    this.secs = $$('#pageText .pg');
    const root = $('#rScroll');
    this.ioNear = new IntersectionObserver((ents) => { for (const e of ents) if (e.isIntersecting) this.fillSection(e.target, +e.target.dataset.page); }, { root, rootMargin: '1400px 0px' });
    this.ioFar = new IntersectionObserver((ents) => {
      for (const e of ents) {
        const sec = e.target;
        // libera páginas-imagem muito longe da tela (economiza memória no celular)
        if (!e.isIntersecting && sec.dataset.filled === '1' && sec.querySelector('canvas')) { sec.style.minHeight = sec.offsetHeight + 'px'; sec.innerHTML = ''; sec.dataset.filled = ''; sec.classList.add('ph'); }
      }
    }, { root, rootMargin: '7000px 0px' });
    for (const sec of this.secs) { this.ioNear.observe(sec); this.ioFar.observe(sec); }
    this.built = true;
  },
  teardownScroll() { this.ioNear?.disconnect(); this.ioFar?.disconnect(); this.ioNear = this.ioFar = null; this.secs = null; },
  async scrollToPage(n, span) {
    const sec = this.pageEl(n); if (!sec) return;
    await this.fillSection(sec, n);
    const sc = $('#rScroll');
    this.autoScroll = true;
    sc.scrollTop += sec.getBoundingClientRect().top - sc.getBoundingClientRect().top - (span ? 0 : 70);
    setTimeout(() => (this.autoScroll = false), 120);
  },
  /** Na rolagem, descobre qual página está no topo da tela. */
  trackScroll() {
    if (this.flow() !== 'scroll' || !this.secs || !this.doc) return;
    const y = $('#rScroll').getBoundingClientRect().top + 130;
    let lo = 0, hi = this.secs.length - 1, ans = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.secs[mid].getBoundingClientRect().top <= y) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    const n = ans + 1;
    if (n !== this.page) { const sec = this.secs[ans]; this.setCurrent(n, sec.dataset.notext === '1'); }
  },

  highlight(scroll = true) {
    $$('#pageText .s.cur').forEach((x) => x.classList.remove('cur'));
    const p = player.pos;
    if (player.state === 'idle' && !this.marked) return;
    const sec = this.pageEl(p.page); if (!sec) return;
    const s = sec.querySelector(`.s[data-k="${p.para}.${p.chunk}"]`);
    if (!s) return;
    s.classList.add('cur');
    if (scroll) {
      const r = s.getBoundingClientRect(), box = $('#rScroll').getBoundingClientRect();
      if (r.top < box.top + 90 || r.bottom > box.bottom - 190) { this.autoScroll = true; s.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); setTimeout(() => (this.autoScroll = false), 700); }
    }
  },
  saveProgress() {
    if (!this.book) return;
    const p = player.state === 'idle' && player.pos.page !== this.page ? { page: this.page, para: 0, chunk: 0 } : player.pos;
    this.book.progress = { ...p, at: Date.now() };
    this.book.furthest = Math.max(this.book.furthest || 1, p.page || 1);
    store.saveBook(this.book, { soon: true });
  },
  updateMeta() {
    const b = this.book; if (!b || !this.doc) return;
    $('#rMeta').textContent = [b.author, `${this.doc.numPages} ${this.doc.numPages === 1 ? 'página' : 'páginas'}`, b.format === 'text' && b.srcType ? b.srcType.toUpperCase() : ''].filter(Boolean).join(' · ');
  },
  countPage() {
    // uma página conta como lida se ficou à vista por 8 s ou foi ouvida
    if (this.book && this.pageShownAt && Date.now() - this.pageShownAt > 8000) store.addPage(this.book.id, this.page);
  },
  flushRead() { this.countPage(); this.pageShownAt = Date.now(); },
};

// tempo lendo: conta enquanto o leitor está aberto, visível, sem áudio e com atividade recente
setInterval(() => {
  if (curView === 'hq' && viewer.rec && !document.hidden && Date.now() - reader.lastActivity < 180000) { store.addRead(viewer.rec.id, 5); return; }
  if (curView !== 'leitor' || !reader.book || document.hidden) return;
  if (player.state === 'playing') return;
  if (Date.now() - reader.lastActivity > 180000) return;
  store.addRead(reader.book.id, 5);
}, 5000);
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove']) window.addEventListener(ev, () => (reader.lastActivity = Date.now()), { passive: true });
$('#rScroll').addEventListener('scroll', () => (reader.lastActivity = Date.now()), { passive: true });

/* controles do leitor */
$('#rBack').onclick = () => { location.hash = '#biblioteca'; };
$('#modeText').onclick = () => reader.setMode('text');
$('#modePdf').onclick = () => reader.setMode('pdf');
$('#pgPrev').onclick = () => reader.turn(-1);
$('#pgNext').onclick = () => reader.turn(1);
$('#pgSlider').addEventListener('input', (e) => { $('#pgNow').innerHTML = pageLabel(+e.target.value, reader.doc?.numPages || 0, false); });
$('#pgSlider').addEventListener('change', (e) => {
  const n = +e.target.value;
  if (player.state === 'playing' || player.state === 'loading') player.jump({ page: n, para: 0, chunk: 0 });
  reader.show(n);
});
$('#rType').onclick = (e) => { e.stopPropagation(); closeMenus(); $('#typePanel').hidden = !$('#typePanel').hidden; };
document.addEventListener('click', (e) => {
  if (!e.target.isConnected) return; // o clique re-renderizou o próprio painel
  if (!$('#typePanel').hidden && !e.target.closest('#typePanel,#rType')) $('#typePanel').hidden = true;
  if (!e.target.closest('.menu,#sleepBtn,#rateBtn')) closeMenus();
});
function stepSize(d) {
  const r = $('#rScroll').getBoundingClientRect();
  zoom.by(d > 0 ? 1.15 : 1 / 1.15, r.left + r.width / 2, r.top + r.height * 0.4);
}
$('#fsUp').onclick = () => stepSize(1);
$('#fsDown').onclick = () => stepSize(-1);
$('#lhRange').oninput = (e) => { store.saveSettings({ lh: +e.target.value }); applyLook(); };
$('#mwRange').oninput = (e) => { store.saveSettings({ mw: +e.target.value }); applyLook(); };
// brilho: para a direita = mais claro (menos sombra por cima da página)
$('#dimRange').oninput = (e) => { store.saveSettings({ bright: Math.round(+e.target.value * 100) / 100 }); applyLook(); };
/* tela sempre ligada */
function syncWake() { wake.set(S().keepAwake !== false && (curView === 'leitor' || curView === 'hq')); }
for (const id of ['#awakeChk', '#awakeChk2']) $(id).addEventListener('change', (e) => { store.saveSettings({ keepAwake: e.target.checked }); applyLook(); syncWake(); });
const WAKE_TXT = { native: 'Ativa', video: 'Ativa', blocked: 'Toque na tela para ativar', off: '' };
wake.onChange((m) => {
  const on = S().keepAwake !== false && (curView === 'leitor' || curView === 'hq');
  const t = !on ? '' : (WAKE_TXT[m] ?? '');
  $('#awakeState').textContent = t;
  $('#awakeState2').textContent = t ? 'Agora: ' + t.toLowerCase() + '.' : '';
  const hs = document.getElementById('hqAwakeState'); if (hs) hs.textContent = t;
});
$('#flowSeg').onclick = (e) => { const b = e.target.closest('[data-flow]'); if (b) reader.setFlow(b.dataset.flow); };
$('#alLeft').onclick = () => { store.saveSettings({ align: 'left' }); applyLook(); };
$('#alJust').onclick = () => { store.saveSettings({ align: 'justify' }); applyLook(); };

$('#pageText').addEventListener('click', (e) => {
  if (e.target.closest('#sampleExit')) { reader.sampleEnd = null; player.setSleep(null); reader.rerender(); return; }
  if (reader.suppressClick) { e.stopPropagation(); return; }
  if (!e.target.closest('.s')) {
    e.popWasOpen = !$('#pop').hidden; // o toque que só fecha o menu de trecho não esconde os controles
    notes.closePopover();
    return; // esconder/mostrar os controles é tratado na área inteira da página (abaixo)
  }
  e.stopPropagation();
  notes.openPopover(e);
});
// seleção de vários trechos (arrastar no computador, toque longo no celular)
let selT;
document.addEventListener('selectionchange', () => {
  clearTimeout(selT);
  selT = setTimeout(() => {
    const sel = window.getSelection();
    if (curView !== 'leitor' || !sel || sel.isCollapsed || !$('#pageText').contains(sel.anchorNode)) return;
    if (sel.toString().trim().length < 2) return;
    notes.openPopover({ target: sel.anchorNode.parentElement, clientX: 0, clientY: 0 });
  }, 650);
});
document.addEventListener('click', (e) => { if (!e.target.isConnected) return; if (!$('#pop').hidden && !e.target.closest('#pop,#pageText .s')) notes.closePopover(); if (!$('#toolsMenu').hidden && !e.target.closest('#toolsMenu,#rTools')) $('#toolsMenu').hidden = true; });
let trackRaf = 0;
$('#rScroll').addEventListener('scroll', () => {
  if (!$('#pop').hidden && innerWidth >= 600) notes.closePopover();
  if (!trackRaf) trackRaf = requestAnimationFrame(() => { trackRaf = 0; reader.trackScroll(); });
  // sincronização leitura → áudio: com o áudio parado, o ponto de partida acompanha o que está na tela
  clearTimeout(reader.scrollT);
  reader.scrollT = setTimeout(() => {
    if (reader.mode !== 'text' || player.state !== 'idle' || !reader.book || reader.autoScroll) return;
    const top = $('#rScroll').getBoundingClientRect().top + 90;
    const sec = reader.pageEl(reader.page) || $('#pageText');
    const s = [...sec.querySelectorAll('.s')].find((x) => x.getBoundingClientRect().bottom > top);
    if (!s) return;
    const [para, chunk] = s.dataset.k.split('.').map(Number);
    if (reader.flow() !== 'scroll' && $('#rScroll').scrollTop < 40) return;
    player.pos = { page: reader.page, para, chunk };
    reader.saveProgress();
  }, 500);
}, { passive: true });

// teclado e gestos
document.addEventListener('keydown', (e) => {
  if (curView !== 'leitor' || e.target.closest('input,select,textarea') || !$('#modal').hidden) return;
  const scrollFlow = reader.flow() === 'scroll';
  if (e.key === 'ArrowRight' || (e.key === 'PageDown' && !scrollFlow)) { e.preventDefault(); reader.turn(1); }
  else if (e.key === 'ArrowLeft' || (e.key === 'PageUp' && !scrollFlow)) { e.preventDefault(); reader.turn(-1); }
  else if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); player.toggle(); }
  else if (e.key === 'Escape' && !$('#typePanel').hidden) { e.preventDefault(); $('#typePanel').hidden = true; }
  else if (e.key === 'Escape' && !$('#pop').hidden) { e.preventDefault(); notes.closePopover(); }
  else if (e.key === 'Escape' && !$('#sheet').hidden) { e.preventDefault(); closeSheet(); }
});
/* arrastar para os lados (modo "deslizar"): a página acompanha o dedo ou o mouse */
const drag = { on: false };
const rs = $('#rScroll');
rs.addEventListener('pointerdown', (e) => {
  if (drag.on && e.pointerId !== drag.id) { // segundo dedo: é pinça, não arraste
    drag.on = false; document.body.classList.remove('dragging');
    const st = $('#pageText'); st.style.transition = ''; st.style.opacity = ''; if (!zoom.live) st.style.transform = '';
    return;
  }
  if (reader.flow() !== 'swipe' || reader.turning || !reader.doc || zoom.live) return;
  if (rs.scrollWidth > rs.clientWidth + 4) return; // página com zoom mais larga que a tela: arrastar move a página
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.target.closest('button,a,input,select,textarea,.pop,.sample-banner')) return;
  Object.assign(drag, { on: true, active: false, id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now(), dx: 0, mouse: e.pointerType === 'mouse' });
});
rs.addEventListener('pointermove', (e) => {
  if (!drag.on || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.active) {
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { drag.on = false; return; } // rolagem vertical normal
    if (drag.mouse && Date.now() - drag.t > 350) { drag.on = false; return; } // segurou parado: quer selecionar texto
    if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    drag.active = true;
    try { rs.setPointerCapture(e.pointerId); } catch (x) {}
    window.getSelection()?.removeAllRanges(); notes.closePopover();
    document.body.classList.add('dragging');
    $('#pageText').style.transition = 'none';
  }
  const N = reader.doc.numPages;
  const atEdge = (dx > 0 && reader.page <= 1) || (dx < 0 && reader.page >= N);
  drag.dx = atEdge ? dx * 0.25 : dx;
  const w = rs.clientWidth;
  $('#pageText').style.transform = `translateX(${drag.dx}px)`;
  $('#pageText').style.opacity = String(1 - Math.min(0.5, Math.abs(drag.dx) / w * 0.6));
});
const endDrag = (e) => {
  if (!drag.on || (e && e.pointerId !== drag.id)) return;
  drag.on = false;
  document.body.classList.remove('dragging');
  if (!drag.active) return;
  reader.suppressClick = true; setTimeout(() => (reader.suppressClick = false), 80);
  const w = rs.clientWidth, dt = Math.max(1, Date.now() - drag.t), v = drag.dx / dt;
  const dir = drag.dx < 0 ? 1 : -1, n = reader.page + dir;
  const ok = n >= 1 && n <= reader.doc.numPages && (Math.abs(drag.dx) > w * 0.2 || Math.abs(v) > 0.45);
  if (ok) reader.slide(dir, drag.dx);
  else { const st = $('#pageText'); st.style.transition = 'transform 220ms cubic-bezier(.22,.7,.25,1), opacity 220ms'; st.style.transform = ''; st.style.opacity = ''; setTimeout(() => (st.style.transition = ''), 240); }
};
rs.addEventListener('pointerup', endDrag);
rs.addEventListener('pointercancel', endDrag);
// trackpad: gesto horizontal de dois dedos também vira a página
let wheelAcc = 0, wheelT;
rs.addEventListener('wheel', (e) => {
  if (reader.flow() !== 'swipe' || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
  wheelAcc += e.deltaX; clearTimeout(wheelT); wheelT = setTimeout(() => (wheelAcc = 0), 200);
  if (Math.abs(wheelAcc) > 90 && !reader.turning) { reader.turn(wheelAcc > 0 ? 1 : -1); wheelAcc = 0; }
}, { passive: true });
let resizeT;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (curView === 'leitor' && (reader.mode === 'pdf' || reader.noText || reader.flow() === 'scroll')) reader.rerender(); }, 250); });

/* ---------------- zoom (qualquer tipo de arquivo) ----------------
   Páginas de texto: o zoom muda o tamanho da letra e o texto se reorganiza, mantendo o trecho lido no lugar.
   Páginas de imagem (PDF no modo Original e páginas sem texto): zoom real, redesenhado em alta resolução. */
const zoom = {
  live: null,
  kindAt(x, y) {
    if (reader.mode === 'pdf') return 'img';
    const el = document.elementFromPoint(x, y);
    const sec = (el && el.closest && el.closest('#pageText .pg')) || reader.pageEl(reader.page);
    return sec && sec.querySelector('.page-img canvas') ? 'img' : 'text';
  },
  value(kind) { return kind === 'img' ? S().zoom : S().fs / 20; },
  label() {
    if (!reader.doc) return;
    const r = $('#rScroll').getBoundingClientRect();
    const k = this.kindAt(r.left + r.width / 2, r.top + r.height * 0.4);
    $('#zVal').textContent = Math.round(this.value(k) * 100) + '%';
    $('#zVal').title = k === 'img' ? 'Zoom da página (toque para voltar a 100%)' : 'Tamanho do texto (toque para voltar ao padrão)';
  },
  begin(x, y) {
    if (!reader.doc || reader.turning) return;
    const pt = $('#pageText'), r = pt.getBoundingClientRect();
    this.live = { kind: this.kindAt(x, y), x, y, s: 1 };
    pt.style.transition = 'none';
    pt.style.transformOrigin = `${x - r.left}px ${y - r.top}px`;
  },
  preview(s) {
    if (!this.live) return;
    const lim = this.live.kind === 'img' ? [0.5 / S().zoom, 4 / S().zoom] : [13 / S().fs, 48 / S().fs];
    this.live.s = Math.max(lim[0], Math.min(lim[1], s));
    $('#pageText').style.transform = `scale(${this.live.s})`;
  },
  async finish() {
    const L = this.live; if (!L) return;
    this.live = null;
    const pt = $('#pageText');
    const done = () => { pt.style.transform = ''; pt.style.transformOrigin = ''; pt.style.transition = ''; };
    if (Math.abs(L.s - 1) < 0.02) { done(); return; }
    await this.apply(L.kind, L.s, L.x, L.y, done);
  },
  /** Aplica o fator mantendo o ponto (x, y) parado na tela. */
  async apply(kind, f, x, y, beforeLayout) {
    const sc = $('#rScroll');
    sc.style.scrollBehavior = 'auto'; // posicionamento instantâneo (a rolagem suave desloca a âncora)
    if (kind === 'text') {
      const fs = Math.max(13, Math.min(48, Math.round(S().fs * f)));
      // âncora: a frase sob o ponto (ou a primeira visível)
      let el = document.elementFromPoint(x, y); el = el && el.closest && el.closest('#pageText .s');
      if (!el) el = $$('#pageText .s').find((t) => t.getBoundingClientRect().bottom > sc.getBoundingClientRect().top + 80);
      beforeLayout && beforeLayout();
      const before = el ? el.getBoundingClientRect().top : 0;
      store.saveSettings({ fs }); applyLook();
      if (el) sc.scrollTop += el.getBoundingClientRect().top - before;
      reader.highlight(false);
    } else {
      const z = Math.max(0.5, Math.min(4, Math.round(S().zoom * f * 20) / 20));
      // âncora: o ponto da imagem sob o dedo/cursor
      const el = document.elementFromPoint(x, y);
      let cv = el && el.closest && el.closest('.page-img') ? el.closest('.page-img').querySelector('canvas') : null;
      const sec = cv ? cv.closest('.pg') : (el && el.closest && el.closest('#pageText .pg')) || reader.pageEl(reader.page);
      if (!cv && sec) cv = sec.querySelector('canvas');
      beforeLayout && beforeLayout();
      const r0 = cv ? cv.getBoundingClientRect() : null;
      const fx = r0 ? (x - r0.left) / r0.width : 0.5, fy = r0 ? (y - r0.top) / r0.height : 0;
      const page = sec ? +sec.dataset.page : reader.page;
      store.saveSettings({ zoom: z }); applyLook();
      await reader.show(page, { force: true });
      const nsec = reader.pageEl(page), ncv = nsec && nsec.querySelector('canvas');
      if (ncv) {
        const r1 = ncv.getBoundingClientRect();
        sc.scrollLeft += r1.left + fx * r1.width - x;
        sc.scrollTop += r1.top + fy * r1.height - y;
      }
    }
    this.wide();
    this.label();
    setTimeout(() => { sc.style.scrollBehavior = ''; }, 50);
  },
  /** Página mais larga que a tela: libera o arraste para os lados (e desliga o "virar página" por arraste). */
  wide() { const sc = $('#rScroll'); sc.dataset.wide = sc.scrollWidth > sc.clientWidth + 4 ? '1' : ''; },
  /** Botões, teclado e roda do mouse (sem pré-visualização). */
  by(f, x, y) { return this.apply(this.kindAt(x, y), f, x, y); },
  /** Volta a 100%: página do tamanho da tela, ou letra no tamanho padrão (20). */
  reset() {
    const r = $('#rScroll').getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height * 0.4, k = this.kindAt(x, y);
    const cur = this.value(k);
    if (Math.abs(cur - 1) < 0.01) return;
    return this.apply(k, 1 / cur, x, y);
  },
};
attachPinch(rs, { enabled: () => curView === 'leitor' && !!reader.doc, start: (x, y) => zoom.begin(x, y), move: (sc) => zoom.preview(sc), end: () => zoom.finish() });
// Ctrl + roda (e pinça do trackpad no Chrome/Edge/Firefox): pré-visualiza e aplica quando para
{
  let t = 0, acc = 1;
  rs.addEventListener('wheel', (e) => {
    if (!e.ctrlKey || !reader.doc) return;
    e.preventDefault();
    if (!zoom.live) { zoom.begin(e.clientX, e.clientY); acc = 1; }
    acc *= Math.exp(-e.deltaY * 0.01);
    zoom.preview(acc);
    clearTimeout(t); t = setTimeout(() => zoom.finish(), 220);
  }, { passive: false });
}
// duplo toque/clique numa página de imagem: 100% <-> 200%
{
  let last = 0, lx = 0, ly = 0;
  $('#pageText').addEventListener('click', (e) => {
    const img = e.target.closest('.page-img'); if (!img) return;
    const now = Date.now();
    if (now - last < 320 && Math.hypot(e.clientX - lx, e.clientY - ly) < 40) {
      last = 0; clearTimeout(hud.tapT); e.dblZoom = true;
      const z = S().zoom;
      zoom.apply('img', z > 1.05 ? 1 / z : 2 / z, e.clientX, e.clientY);
    } else { last = now; lx = e.clientX; ly = e.clientY; }
  });
}
/* ---------------- leitura imersiva: esconder controles e tela cheia ---------------- */
// toque em qualquer lugar sem texto da página (margens, entre parágrafos, imagem): esconde/mostra os controles
$('#rScroll').addEventListener('click', (e) => {
  if (curView !== 'leitor' || !reader.doc || reader.suppressClick || e.dblZoom) return;
  if (e.target.closest('#pageText .s, button, a, input, select, textarea, .sample-banner')) return;
  if (e.popWasOpen ?? !$('#pop').hidden) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  // nas páginas de imagem, espera para não confundir com o duplo toque (zoom)
  if (e.target.closest('.page-img')) { clearTimeout(hud.tapT); hud.tapT = setTimeout(() => hud.toggle(), 330); }
  else hud.toggle();
});
const hud = {
  tapT: 0,
  get hidden() { return document.body.classList.contains('hud-off'); },
  set(hide) {
    if (hide === this.hidden) return;
    document.body.classList.toggle('hud-off', hide);
    if (hide) { closeMenus(); $('#typePanel').hidden = true; $('#toolsMenu').hidden = true; this.page(); }
    $('#fullToolLbl').textContent = document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia';
  },
  toggle() { if (curView === 'leitor' && reader.doc) this.set(!this.hidden); },
  page() {
    if (!reader.doc) return;
    const n = reader.page, N = reader.doc.numPages, left = N - n;
    $('#hudPg').textContent = `${n} / ${N}` + (left ? ` · faltam ${left}` : '');
  },
  /** Tela cheia + controles escondidos. Onde o navegador não deixa (iPhone), só esconde os controles. */
  async fullscreen() {
    if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch (e) {} this.set(false); return; }
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    let ok = false;
    if (req) { try { await req.call(el, { navigationUI: 'hide' }); ok = true; } catch (e) { ok = false; } }
    this.set(true);
    if (!ok) toast('Este navegador não permite tela cheia aqui: escondi os controles. Toque numa área sem texto para mostrá-los de novo.', 5000);
    else toast('Toque numa área sem texto para mostrar os controles.', 2600);
  },
  reset() { clearTimeout(this.tapT); this.set(false); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); },
};
$('#rFull').onclick = () => hud.fullscreen();
document.addEventListener('fullscreenchange', () => {
  // saiu da tela cheia (botão voltar, gesto do sistema): mostra os controles de novo
  if (!document.fullscreenElement && curView === 'leitor') hud.set(false);
  $('#fullToolLbl').textContent = document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia';
});
document.addEventListener('keydown', (e) => {
  if (curView !== 'leitor' || e.target.closest('input,select,textarea') || !$('#modal').hidden) return;
  if ((e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); hud.toggle(); }
  else if (e.key === 'Escape' && hud.hidden && $('#pop').hidden && $('#sheet').hidden && $('#typePanel').hidden) { e.preventDefault(); hud.set(false); }
});

$('#zIn').onclick = () => stepSize(1);
$('#zOut').onclick = () => stepSize(-1);
$('#zVal').onclick = () => zoom.reset();
document.addEventListener('keydown', (e) => {
  if (curView !== 'leitor' || e.ctrlKey || e.metaKey || e.target.closest('input,select,textarea') || !$('#modal').hidden) return;
  if (e.key === '+' || e.key === '=') { e.preventDefault(); stepSize(1); }
  else if (e.key === '-' || e.key === '_') { e.preventDefault(); stepSize(-1); }
});

/* ---------------- player na interface ---------------- */
function status(msg) { $('#plStatus').textContent = msg || ''; }
$('#plPlay').onclick = () => {
  if (!reader.book) return;
  if (reader.book.hasText === false) { toast('Este PDF não tem texto para ler em voz alta.'); return; }
  if (player.state === 'idle' && player.pos.page !== reader.page) player.pos = { page: reader.page, para: 0, chunk: 0 };
  if (player.state === 'idle' && reader.noText) toast('Esta página não tem texto: a leitura começa na próxima página com texto.', 4000);
  player.toggle();
};
$('#plPrev').onclick = () => player.skip(-1);
$('#plNext').onclick = () => player.skip(1);

player.on('state', ({ state, msg }) => {
  const b = $('#plPlay');
  b.classList.toggle('on', state === 'playing' || state === 'loading');
  b.classList.toggle('loading', state === 'loading');
  b.setAttribute('aria-label', state === 'playing' ? 'Pausar' : 'Ouvir');
  if (state === 'playing') status(engineLabel());
  else if (state === 'loading') status(typeof msg === 'string' && msg ? msg : 'Preparando…');
  else if (state === 'paused') status('Pausado');
  else status(typeof msg === 'string' ? msg : '');
  reader.highlight(false);
  ambient.duck(state === 'playing');
  if (curView === 'biblioteca') renderLibrary();
});
player.on('pos', (pos) => {
  if (!reader.book) return;
  const playing = player.state === 'playing' || player.state === 'loading';
  if (pos.page !== reader.page && playing && reader.flow() === 'scroll') {
    store.addPage(reader.book.id, reader.page);
    const sec = reader.pageEl(pos.page);
    reader.setCurrent(pos.page, false);
    if (sec) reader.fillSection(sec, pos.page).then(() => reader.highlight(true));
  } else if (pos.page !== reader.page && playing) { store.addPage(reader.book.id, reader.page); reader.show(pos.page); }
  else reader.highlight(true);
  player.setMeta({ title: reader.book.title, author: reader.book.author, cover: reader.book.cover, page: pos.page });
  if (player.state === 'playing') status(engineLabel());
  clearTimeout(reader.posT); reader.posT = setTimeout(() => reader.saveProgress(), 1500);
});
player.on('claude-hidden', () => {
  // ao voltar para a página, oferece trocar para a voz que continua com a tela desligada
  const offer = async () => {
    document.removeEventListener('visibilitychange', onVis);
    if (!player.engines.neural) return;
    const r = await modal({ title: 'A leitura parou', html: '<p>A voz do Claude não toca com a tela desligada ou com a página oculta. A <b>voz neural</b> continua tocando nesses casos (e aparece nos controles de mídia do celular).</p>', actions: [{ label: 'Agora não', value: null }, { label: 'Usar voz neural e continuar', value: 'ok', primary: true }] });
    if (r === 'ok') { store.saveSettings({ engine: 'neural' }); syncVoicePrefs(); player.play(); }
  };
  const onVis = () => { if (!document.hidden) offer(); };
  if (document.hidden) document.addEventListener('visibilitychange', onVis); else offer();
});
player.on('status', (m) => status(m || (player.state === 'playing' ? engineLabel() : '')));
player.on('listen', (secs) => { if (reader.book) store.addListen(reader.book.id, secs); });
player.on('end', () => { status('Fim do livro'); if (reader.book && !reader.book.finished) { reader.book.finished = true; reader.book.finishedAt = Date.now(); store.saveBook(reader.book); toast('Você terminou o livro! Que tal avaliá-lo?', 5000); } });
player.on('sample-end', () => { status('Fim da amostra'); toast('Fim da amostra do 1º capítulo.', 4000); });
player.on('error', (m) => { status(''); toast(typeof m === 'string' ? m : 'Erro na leitura em voz alta', 6000); });
player.on('download', (m) => {
  if (m.phase === 'init') return status('Carregando a voz neural…');
  const p = m.total ? Math.round(m.loaded / m.total * 100) : 0;
  status(`Baixando voz neural ${p ? p + '%' : (m.loaded / 1048576).toFixed(0) + ' MB'} — só na primeira vez`);
});
player.on('sleep', (s) => {
  $('#sleepLbl').textContent = !s ? 'Timer' : s.type === 'page' ? 'Fim da pág.' : s.type === 'until' ? 'Amostra' : Math.ceil(s.left / 60000) + ' min';
  $('#sleepBtn').classList.toggle('active', !!s);
});

function engineLabel() {
  return { neural: 'Voz neural no aparelho', system: 'Voz do sistema', claude: 'Voz do Claude' }[player.engineName] + ` · ${player.rate.toFixed(2).replace(/0$/, '')}×`;
}
function closeMenus() { $('#sleepMenu').hidden = true; $('#rateMenu').hidden = true; }
$('#sleepBtn').onclick = (e) => {
  e.stopPropagation();
  const m = $('#sleepMenu'); const open = m.hidden; closeMenus(); if (!open) return;
  const opts = [['off', 'Desligado'], ['10', '10 minutos'], ['20', '20 minutos'], ['30', '30 minutos'], ['45', '45 minutos'], ['60', '1 hora'], ['page', 'Ao fim da página']];
  m.innerHTML = opts.map(([v, l]) => `<button data-sleep="${v}">${l}</button>`).join('');
  m.hidden = false;
};
$('#sleepMenu').onclick = (e) => {
  const b = e.target.closest('[data-sleep]'); if (!b) return;
  const v = b.dataset.sleep;
  player.setSleep(v === 'off' ? null : v === 'page' ? { type: 'page' } : { type: 'min', endAt: Date.now() + v * 60000 });
  closeMenus(); toast(v === 'off' ? 'Timer desligado' : v === 'page' ? 'Para ao fim desta página' : `A leitura para em ${v} minutos`);
};
const RATES = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
$('#rateBtn').onclick = (e) => {
  e.stopPropagation();
  const m = $('#rateMenu'); const open = m.hidden; closeMenus(); if (!open) return;
  const lim = player.engineName === 'claude' ? RATES.filter((r) => r >= 0.7 && r <= 1.5) : RATES;
  m.innerHTML = lim.map((r) => `<button data-rate="${r}" class="${Math.abs(r - player.rate) < 0.01 ? 'active' : ''}">${r.toString().replace('.', ',')}×${r === 1 ? '<span class="muted">normal</span>' : ''}</button>`).join('');
  m.hidden = false;
};
$('#rateMenu').onclick = (e) => { const b = e.target.closest('[data-rate]'); if (!b) return; setRate(+b.dataset.rate); closeMenus(); };
function setRate(r) {
  player.setRate(r); store.saveSettings({ rate: r });
  $('#rateBtn').textContent = r.toFixed(2).replace(/\.?0+$/, '').replace('.', ',') + '×';
  $('#rateSet').value = r; $('#rateSetOut').textContent = $('#rateBtn').textContent;
  if (player.state === 'playing') status(engineLabel());
}

/* ---------------- motores de voz e ajustes ---------------- */
function engineAvailable(name) { return !!player.engines[name]; }
function syncVoicePrefs() {
  const s = S();
  let eng = s.engine && engineAvailable(s.engine) ? s.engine : (engineAvailable('neural') ? 'neural' : engineAvailable('claude') ? 'claude' : 'system');
  player.engineName = eng;
  player.voiceKey = (s.voices || {})[eng + ':' + player.lang] || null;
  player.setRate(s.rate || 1);
  setRate(s.rate || 1);
}
function renderSettings() {
  const s = S();
  applyLook();
  const lang = reader.book?.lang || 'pt';
  const engines = [
    { key: 'neural', name: 'Voz neural no aparelho (tela desligada)', note: window.__inArtifact ? 'Voz Faber, em português, embutida no app: gerada no seu aparelho e tocada como áudio, então continua com a tela desligada e aparece nos controles de mídia. Na 1ª vez carrega cerca de 90 MB; depois fica guardada.' : 'Natural, funciona offline depois do download (~63 MB por voz) e continua tocando com a tela bloqueada.' },
    { key: 'claude', name: 'Voz do Claude', note: window.__inArtifact ? 'Vozes do Claude, sem download, só no navegador do computador (Chrome/Edge). Para quando a página fica oculta ou a tela apaga.' : 'Disponível quando o app é aberto pelo Claude.' },
    { key: 'system', name: 'Vozes do sistema', note: 'Instantâneas, usam as vozes do seu aparelho. No iPhone param quando a tela bloqueia.' },
  ];
  $('#engineList').innerHTML = engines.map((e) => `<label class="engine ${engineAvailable(e.key) ? '' : 'off'}"><input type="radio" name="eng" value="${e.key}" ${player.engineName === e.key ? 'checked' : ''} ${engineAvailable(e.key) ? '' : 'disabled'}><b>${e.name}</b><small>${e.note}</small></label>`).join('');
  const eng = player.engines[player.engineName];
  const voices = eng ? eng.voices(lang) : [];
  const cur = (s.voices || {})[player.engineName + ':' + lang];
  $('#voiceSel').innerHTML = voices.length ? voices.map((v) => `<option value="${esc(v.key)}" ${v.key === cur ? 'selected' : ''}>${esc(v.name)}</option>`).join('') : '<option>Padrão</option>';
  $('#rateSet').value = s.rate; $('#rateSetOut').textContent = String(s.rate).replace('.', ',') + '×';
  $('#engineNote').textContent = `Vozes para livros em ${{ pt: 'português', en: 'inglês', es: 'espanhol' }[lang] || lang}. O idioma de cada livro é detectado ao importar.`;
  renderStorage();
}
async function renderStorage() {
  let est = '';
  try { const e = await navigator.storage.estimate(); est = `Neste aparelho: ${(e.usage / 1048576).toFixed(0)} MB usados.`; } catch (e) {}
  const booksOnly = [...store.books.values()].filter((b) => b.kind !== 'comic');
  const n = booksOnly.length, inCloud = booksOnly.filter((b) => b.assetId).length;
  const cs = [...store.books.values()].filter((b) => b.kind === 'comic'), csCloud = cs.filter((b) => b.cloudDone).length;
  $('#storageInfo').textContent = store.cloudOn
    ? `Sincronizado com a nuvem do Claude: biblioteca, progresso, ajustes e métricas acompanham você entre celular e computador. ${inCloud} de ${n} livros guardados na nuvem (até 20 MB cada)${cs.length ? `; ${csCloud} de ${cs.length} quadrinhos` : ''}. ${est}`
    : `${n} ${n === 1 ? 'livro salvo' : 'livros salvos'}${cs.length ? ` e ${cs.length} ${cs.length === 1 ? 'quadrinho' : 'quadrinhos'}` : ''} neste aparelho. ${est} Abra o app pelo Claude para sincronizar entre aparelhos.`;
}
$('#engineList').addEventListener('change', (e) => { if (e.target.name === 'eng') { store.saveSettings({ engine: e.target.value }); syncVoicePrefs(); player.setEngine(e.target.value); renderSettings(); } });
$('#voiceSel').addEventListener('change', (e) => {
  const lang = reader.book?.lang || 'pt';
  store.saveSettings({ voices: { ...(S().voices || {}), [player.engineName + ':' + lang]: e.target.value } });
  if (lang === player.lang) player.setVoice(e.target.value);
});
$('#rateSet').addEventListener('input', (e) => setRate(+e.target.value));
$('#voiceTest').onclick = async () => {
  const lang = reader.book?.lang || 'pt';
  const sample = { pt: 'Era uma vez um leitor que gostava de ouvir histórias antes de dormir.', en: 'Once upon a time, there was a reader who loved listening to stories before bed.', es: 'Había una vez un lector al que le encantaba escuchar historias antes de dormir.' }[lang];
  const tmp = new Player({ getPage: async (n) => n === 1 ? [{ t: sample, c: [sample] }] : [], pageCount: () => 1, audio: $('#audioEl'), keepAlive: null });
  if (player.engines.claude) tmp.attachClaude(player.engines.claude.t);
  player.stop();
  tmp.engineName = player.engineName; tmp.lang = lang; tmp.voiceKey = $('#voiceSel').value; tmp.rate = player.rate;
  tmp.on('download', (m) => { const p = m.total ? Math.round(m.loaded / m.total * 100) : 0; $('#engineNote').textContent = m.phase === 'init' ? 'Carregando a voz…' : `Baixando voz neural… ${p}%`; });
  tmp.on('state', ({ state }) => { if (state === 'playing') $('#engineNote').textContent = 'Tocando amostra…'; if (state === 'idle') renderSettings(); });
  tmp.on('error', (m) => toast(typeof m === 'string' ? m : 'Falha ao testar a voz', 6000));
  tmp.play();
};
$('#exportStats').onclick = async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(store.stats, null, 1)); toast('Métricas copiadas'); } catch (e) { toast('Não foi possível copiar'); }
};

/* ---------------- métricas ---------------- */
let weekOff = 0;
function weekDays(off) {
  const now = new Date(); const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow + off * 7);
  return [...Array(7)].map((_, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return x; });
}
function sumDay(k) {
  const day = store.stats.days[k]; const o = { l: 0, r: 0, p: 0, books: {} };
  if (!day) return o;
  for (const [id, r] of Object.entries(day.b || {})) { o.l += r.l || 0; o.r += r.r || 0; o.p += (r.p || []).length; o.books[id] = r; }
  return o;
}
function sumWeek(off) {
  const days = weekDays(off).map((d) => ({ d, k: dayKey(d), ...sumDay(dayKey(d)) }));
  return { days, l: days.reduce((a, x) => a + x.l, 0), r: days.reduce((a, x) => a + x.r, 0), p: days.reduce((a, x) => a + x.p, 0) };
}
function streak() {
  let n = 0; const d = new Date();
  const active = (k) => { const s = sumDay(k); return s.l + s.r > 60 || s.p > 0; };
  if (!active(dayKey(d))) d.setDate(d.getDate() - 1);
  while (active(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function delta(a, b, unit) {
  if (!b && !a) return '';
  if (!b) return '<em class="up">novo</em>';
  const p = Math.round((a - b) / b * 100);
  return p === 0 ? '<em>= semana passada</em>' : `<em class="${p > 0 ? 'up' : 'down'}">${p > 0 ? '+' : ''}${p}% vs. anterior</em>`;
}
function renderStats() {
  const w = sumWeek(weekOff), prev = sumWeek(weekOff - 1);
  const d0 = w.days[0].d, d6 = w.days[6].d;
  const f = (d) => d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
  $('#statsTitle').textContent = weekOff === 0 ? 'Sua semana' : weekOff === -1 ? 'Semana passada' : 'Semana de ' + f(d0);
  $('#statsRange').textContent = `${f(d0)} – ${f(d6)} · ${w.l + w.r > 0 ? fmtMin(w.l + w.r) + ' com livros' : 'nenhuma leitura registrada ainda'}`;
  $('#weekNext').disabled = weekOff >= 0;
  const done = [...store.books.values()].filter((b) => b.finished && b.kind !== 'comic').length;
  $('#kpis').innerHTML = [
    [Math.round(w.l / 60), 'minutos ouvidos', delta(w.l, prev.l)],
    [w.p, w.p === 1 ? 'página lida' : 'páginas lidas', delta(w.p, prev.p)],
    [Math.round(w.r / 60), 'minutos lendo', delta(w.r, prev.r)],
    [habits.streak(), 'dias seguidos na meta', `<em>${done} ${done === 1 ? 'livro concluído' : 'livros concluídos'}</em>`],
  ].map(([v, l, dl]) => `<div class="kpi"><b>${v.toLocaleString('pt-BR')}</b><span>${l}</span>${dl}</div>`).join('');
  const today = dayKey();
  const bars = (key, fmt) => {
    const max = Math.max(1, ...w.days.map((x) => x[key]));
    return w.days.map((x) => {
      const v = x[key];
      return `<div class="bar ${x.k === today ? 'today' : ''}"><span class="v">${v ? fmt(v) : ''}</span><div class="col"><i style="height:${(v / max * 100).toFixed(1)}%"></i></div><span class="d">${x.d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</span></div>`;
    }).join('');
  };
  $('#chartListen').innerHTML = bars('l', (v) => Math.round(v / 60) || '<1');
  $('#chartPages').innerHTML = bars('p', (v) => v);
  // por livro
  const per = {};
  for (const x of w.days) for (const [id, r] of Object.entries(x.books)) { const o = per[id] = per[id] || { l: 0, r: 0, p: 0 }; o.l += r.l || 0; o.r += r.r || 0; o.p += (r.p || []).length; }
  const rows = Object.entries(per).sort((a, b) => (b[1].l + b[1].r) - (a[1].l + a[1].r));
  $('#perBook').innerHTML = rows.length ? rows.map(([id, o]) => {
    const b = store.books.get(id) || { title: 'Livro removido', pages: 0 };
    return `<div class="pb"><div class="th">${b.cover ? `<img src="${esc(b.cover)}" alt="">` : ''}</div>
      <div><div class="nm">${esc(b.title)}</div><div class="meter"><i style="width:${b.pages ? pct(b) : 0}%"></i></div></div>
      <div class="n">${fmtMin(o.l)}<small>ouvindo</small></div>
      <div class="n p">${o.p} pág.<small>${fmtMin(o.r)} lendo</small></div></div>`;
  }).join('') : '<p class="muted">Abra um livro ou toque em ouvir — o tempo aparece aqui.</p>';
  // mapa de calor (18 semanas)
  const end = weekDays(0)[6]; const cells = [];
  const start = new Date(end); start.setDate(end.getDate() - 18 * 7 + 1);
  const vals = []; for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) { const s = sumDay(dayKey(d)); vals.push({ k: dayKey(d), v: s.l + s.r, d: new Date(d) }); }
  const mx = Math.max(60, ...vals.map((x) => x.v));
  for (const x of vals) {
    const a = x.v ? 0.2 + 0.8 * Math.min(1, x.v / mx) : 0;
    cells.push(`<i title="${x.d.toLocaleDateString('pt-BR')}: ${fmtMin(x.v)}" style="${a ? `background:color-mix(in srgb,var(--bar1) ${Math.round(a * 100)}%,transparent)` : ''}"></i>`);
  }
  $('#heat').innerHTML = cells.join('');
  renderHabits();
}
async function renderHabits() {
  // meta diária
  const g = habits.goal(), gp = habits.goalProgress();
  $('#goalBox').innerHTML = `${habits.ringSvg(gp.pct, 110, 10)}<div class="gb"><b>${gp.done} / ${gp.target} ${g.type === 'pages' ? 'páginas' : 'min'}</b>
    <p>${gp.met ? 'Meta de hoje cumprida!' : `Faltam ${gp.target - gp.done} ${g.type === 'pages' ? 'páginas' : 'minutos'} hoje`} · sequência de ${habits.streak()} ${habits.streak() === 1 ? 'dia' : 'dias'} (recorde: ${habits.bestStreak()})</p>
    <div class="goal-set"><label class="muted" for="goalVal">Meta</label><input id="goalVal" type="number" min="1" max="1000" value="${g.value}"><select id="goalType" class="glass select"><option value="minutes" ${g.type === 'minutes' ? 'selected' : ''}>min por dia</option><option value="pages" ${g.type === 'pages' ? 'selected' : ''}>páginas por dia</option></select></div></div>`;
  const saveGoal = () => { const v = Math.max(1, Math.min(1000, +$('#goalVal').value || 20)); store.saveSettings({ goal: { type: $('#goalType').value, value: v } }); renderHabits(); };
  $('#goalVal').onchange = saveGoal; $('#goalType').onchange = saveGoal;
  // ritmo e gêneros
  const pc = habits.pace();
  const cur = [...store.books.values()].filter((b) => b.kind !== 'comic' && !b.finished && b.lastOpenedAt).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0];
  const left = cur ? cur.pages - (cur.progress?.page || 1) : 0;
  $('#paceBox').innerHTML = `<div class="pace"><div><b>${pc.pph ? Math.round(pc.pph) : '—'}</b><span>páginas por hora</span></div><div><b>${Math.round(pc.minsPerDay)} min</b><span>média por dia (28 dias)</span></div></div>
    ${cur && pc.pph ? `<p class="hint" style="margin:-6px 0 14px">No seu ritmo, faltam cerca de <b>${fmtMin(left / pc.pph * 3600)}</b> para terminar “${esc(cur.title)}”.</p>` : ''}`;
  $('#genreBox').innerHTML = habits.genresHtml(habits.totals());
  // desafios e conquistas
  $('#chalBox').innerHTML = habits.challengesHtml(habits.challenges());
  const all = await store.allNotes(); const flat = Object.values(all).flat();
  $('#achBox').innerHTML = habits.achievementsHtml(habits.achievements({ total: flat.length, quote: flat.filter((n) => n.type === 'quote').length }));
  // retrospectiva
  const years = [...new Set([new Date().getFullYear(), ...Object.keys(store.stats.days).map((k) => +k.slice(0, 4))])].sort((a, b) => b - a);
  const ys = $('#yearSel'); const sel = +ys.value || years[0];
  ys.innerHTML = years.map((y) => `<option ${y === sel ? 'selected' : ''}>${y}</option>`).join('');
  ys.onchange = () => renderHabits();
  $('#retroBox').innerHTML = habits.retrospective(sel, flat.filter((n) => new Date(n.at).getFullYear() === sel).length);
}
$('#chalBox').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-edit-year]')) return;
  const r = await modal({ title: 'Desafio do ano', html: `<label for="yg">Quantos livros você quer concluir em ${new Date().getFullYear()}?</label><input type="text" inputmode="numeric" id="yg" value="${store.settings.yearGoal || 12}">`, actions: [{ label: 'Cancelar', value: null }, { label: 'Salvar', value: 'ok', primary: true }] });
  if (r === 'ok') { store.saveSettings({ yearGoal: Math.max(1, Math.min(365, parseInt($('#yg').value) || 12)) }); renderHabits(); }
});
$('#statNav').onclick = (e) => { const b = e.target.closest('[data-sec]'); if (!b) return; const el = $('#' + b.dataset.sec); (el.closest('.card') || el).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); };
$('#weekPrev').onclick = () => { weekOff--; renderStats(); };
$('#weekNext').onclick = () => { if (weekOff < 0) { weekOff++; renderStats(); } };


/* ---------------- avaliações ---------------- */
async function rateBook(b) {
  let val = b.rating || 0;
  const p = modal({ title: 'Sua nota para “' + b.title + '”', html: `<div class="stars" id="stars">${[1, 2, 3, 4, 5].map((i) => `<button data-star="${i}" class="${i <= val ? 'on' : ''}" aria-label="${i} estrela${i > 1 ? 's' : ''}">${STAR}</button>`).join('')}</div><p class="hint">As notas melhoram suas recomendações em Descobrir.</p>`, actions: [{ label: 'Agora não', value: null }, { label: 'Salvar', value: 'ok', primary: true }] });
  $('#stars').onclick = (e) => { const x = e.target.closest('[data-star]'); if (!x) return; val = +x.dataset.star; $$('#stars button').forEach((y) => y.classList.toggle('on', +y.dataset.star <= val)); };
  if ((await p) === 'ok' && val) { b.rating = val; await store.saveBook(b); toast('Avaliação salva'); }
}

/* ---------------- exportação de anotações ---------------- */
async function exportMenu(ids) {
  const v = await modal({ title: 'Exportar anotações', html: `<div class="menu-list"><button class="btn glass" data-v="pdf">PDF</button><button class="btn glass" data-v="md">Copiar em Markdown</button></div>`, actions: [{ label: 'Fechar', value: null }] });
  if (v) notes.exportAs(v, ids);
}

/* ---------------- amostra do 1º capítulo ---------------- */
async function openSample(id, mode) {
  location.hash = '#livro-' + id;
  // espera o leitor abrir o livro
  for (let i = 0; i < 100 && !(reader.book?.id === id && reader.doc); i++) await new Promise((r) => setTimeout(r, 100));
  if (!reader.doc) return;
  for (let p = 1; p <= Math.min(reader.doc.numPages, 40); p++) await reader.getPage(p);
  const chs = await study.chapters();
  const first = chs.find((c) => c.title !== 'Início' && c.end - c.start >= 0) || chs[0];
  reader.sampleEnd = Math.max(first.end, Math.min(reader.doc.numPages, 3));
  const startPage = first.start || 1;
  await reader.show(startPage);
  player.pos = { page: startPage, para: 0, chunk: 0 };
  player.setSleep({ type: 'until', page: reader.sampleEnd });
  if (mode === 'listen') player.play();
}

/* ---------------- descobrir ---------------- */
let recs = null;
function renderDiscover() {
  const unread = [...store.books.values()].filter((b) => b.kind !== 'comic' && b.hasText !== false && !(b.progress && (b.progress.page > 1 || b.progress.para > 0)) && !b.finished);
  $('#sampleBox').innerHTML = unread.length ? `<div class="samples">${unread.map((b) => `<div class="smp"><div class="th">${b.cover ? `<img src="${esc(b.cover)}" alt="">` : ''}</div><div><b>${esc(b.title)}</b><div class="muted" style="font-size:13.5px">${esc(b.author || '')} ${b.genre ? '· ' + esc(b.genre) : ''}</div></div><div class="acts"><button class="btn glass sm" data-smp="read" data-id="${esc(b.id)}">Ler</button><button class="btn glass primary sm" data-smp="listen" data-id="${esc(b.id)}">Ouvir</button></div></div>`).join('')}</div>`
    : '<p class="muted">Todos os seus livros já foram começados. Adicione um PDF novo para experimentar o primeiro capítulo.</p>';
  $('#recBtn').hidden = !ai.aiAvailable() && !window.__inArtifact;
  if (!recs) $('#recBox').innerHTML = ai.aiAvailable() ? `<div class="card"><p class="muted" style="margin:0">Toque em <b>Recomendar livros</b>: o Claude analisa seus livros, gêneros e notas para sugerir os próximos.${store.books.size < 2 ? ' Avalie alguns livros para recomendações melhores.' : ''}</p></div>` : `<div class="card"><p class="muted" style="margin:0">${esc(ai.NO_AI)}</p></div>`;
}
$('#sampleBox').addEventListener('click', (e) => { const b = e.target.closest('[data-smp]'); if (b) openSample(b.dataset.id, b.dataset.smp); });
$('#recBtn').onclick = async () => {
  if (!ai.aiAvailable()) { toast(ai.NO_AI, 6000); return; }
  const hist = [...store.books.values()].map((b) => `- ${b.kind === 'comic' ? '[HQ] ' : ''}${b.title}${b.author ? ' — ' + b.author : ''}${b.genre ? ' [' + b.genre + ']' : ''}${b.rating ? ' nota ' + b.rating : ''}${b.finished ? ' (concluído)' : b.progress?.page > 1 ? ' (lendo)' : ''}`).join('\n') || '(biblioteca vazia — sugira clássicos variados)';
  $('#recBox').innerHTML = '<div class="card"><p class="muted thinking" style="margin:0">Analisando seu histórico…</p></div>';
  $('#recBtn').disabled = true;
  try {
    const list = await ai.recommend(hist);
    recs = (Array.isArray(list) ? list : []).filter((r) => r && r.title);
    $('#recBox').innerHTML = `<div class="recs">${recs.map((r) => {
      const q = encodeURIComponent(r.title + ' ' + (r.author || ''));
      return `<div class="rec"><span class="g">${esc(r.genre || '')}</span><h4>${esc(r.title)}</h4><span class="a">${esc(r.author || '')}</span><p>${esc(r.why || '')}</p>
        ${r.public_domain ? '<span class="pd">Domínio público — edição gratuita</span>' : ''}
        <div class="acts"><a class="btn glass sm" href="https://openlibrary.org/search?q=${q}" target="_blank" rel="noopener">Ver amostra</a>${r.public_domain ? `<a class="btn glass sm" href="https://www.gutenberg.org/ebooks/search/?query=${q}" target="_blank" rel="noopener">Baixar grátis</a>` : ''}</div></div>`;
    }).join('')}</div><p class="hint">Baixe o PDF e adicione-o na Biblioteca: aí dá para ler ou ouvir o 1º capítulo como amostra.</p>`;
  } catch (e) { $('#recBox').innerHTML = `<div class="card"><p class="muted" style="margin:0">${esc(ai.errText(e))}</p></div>`; }
  $('#recBtn').disabled = false;
};

/* ---------------- ferramentas do leitor ---------------- */
$('#rAI').onclick = () => { closeMenus(); study.open('ask'); };
$('#rTools').onclick = (e) => { e.stopPropagation(); closeMenus(); $('#typePanel').hidden = true; $('#modeToolLbl').textContent = reader.mode === 'text' ? 'Ver página original' : 'Ver como texto'; $('[data-tool="mode"]').hidden = reader.doc?.kind !== 'pdf'; $('#toolsMenu').hidden = !$('#toolsMenu').hidden; };
$('#toolsMenu').onclick = (e) => {
  const b = e.target.closest('[data-tool]'); if (!b) return;
  $('#toolsMenu').hidden = true;
  const t = b.dataset.tool;
  if (t === 'notes') notes.panel();
  if (t === 'summary') study.open('summary');
  if (t === 'ask') study.open('ask');
  if (t === 'study') study.open('guide');
  if (t === 'ambient') ambientPanel();
  if (t === 'focus') focus.on ? focus.exit() : focus.enter();
  if (t === 'full') hud.fullscreen();
  if (t === 'mode') reader.setMode(reader.mode === 'text' ? 'pdf' : 'text');
};
$('#sheetClose').onclick = () => closeSheet();
$('#pomoGo').onclick = () => focus.toggleTimer();
$('#pomoReset').onclick = () => focus.reset();
$('#focusExit').onclick = () => focus.exit();

function ambientPanel() {
  const body = openSheet('Som ambiente');
  const draw = () => {
    const s = S();
    const g = reader.book?.genre;
    body.innerHTML = `<p class="muted" style="margin-top:0">Sons gerados na hora, sem download. Ficam mais baixos enquanto a voz lê.</p>
      <div class="scene-list">${SCENES.map((x) => `<button data-scene="${x.key}" class="${ambient.scene === x.key ? 'active' : ''}">${esc(x.name)}${g && GENRE_SCENE[g] === x.key ? '<br><small class="muted">combina com ' + esc(g.toLowerCase()) + '</small>' : ''}</button>`).join('')}</div>
      <div class="row-field"><label for="ambVol">Volume</label><input type="range" id="ambVol" min="0" max="1" step="0.02" value="${ambient.volume}"></div>
      <label class="engine" style="grid-template-columns:auto 1fr"><input type="checkbox" id="ambAuto" ${s.ambientAuto ? 'checked' : ''}><b>Trilha automática pelo gênero</b><small>Ao abrir um livro com o som ligado, troca para a trilha do gênero.</small></label>
      <div style="margin-top:14px"><button class="btn glass" id="ambOff" ${ambient.scene ? '' : 'disabled'}>Desligar som</button></div>`;
  };
  draw();
  body.onclick = (e) => {
    const b = e.target.closest('[data-scene]'); if (b) { ambient.play(b.dataset.scene); draw(); }
    if (e.target.closest('#ambOff')) { ambient.stop(); draw(); }
  };
  body.oninput = (e) => { if (e.target.id === 'ambVol') ambient.setVolume(+e.target.value); };
  body.onchange = (e) => { if (e.target.id === 'ambAuto') store.saveSettings({ ambientAuto: e.target.checked }); };
}

/* ---------------- marcadores (botão e voz) ---------------- */
$('#bmBtn').onclick = async () => { if (!reader.book) return; await notes.bookmarkHere(); toast('Trecho salvo nos marcadores'); };
$('#micBtn').onclick = () => {
  if (!reader.book) return;
  const was = player.state === 'playing';
  if (was) player.pause();
  const btn = $('#micBtn'); btn.classList.add('listening');
  status('Ouvindo… diga “salvar esse trecho” ou “nota: …”');
  const lang = reader.book.lang === 'en' ? 'en-US' : reader.book.lang === 'es' ? 'es-ES' : 'pt-BR';
  listenOnce(lang, (t) => status('“' + t + '”')).then(async (text) => {
    btn.classList.remove('listening');
    if (!text) { status('Não ouvi nada.'); }
    else {
      const cmd = parseVoice(text);
      await notes.bookmarkHere(cmd.note, true);
      status(cmd.kind === 'note' ? 'Nota de voz salva' : 'Trecho salvo por voz');
      toast(cmd.note ? `Salvo: “${cmd.note}”` : 'Trecho salvo nos marcadores');
    }
    if (was) setTimeout(() => player.play(), 400);
  }).catch((e) => { btn.classList.remove('listening'); status(''); toast(e.code === 'not_granted' ? 'Microfone não permitido.' : (e.message || 'Comando de voz indisponível'), 5000); if (was) player.play(); });
};

/* ---------------- falar um texto avulso (ex.: resumo) ---------------- */
let sidePlayer = null;
function speakText(text) {
  player.pause();
  if (sidePlayer) sidePlayer.stop();
  const paras = text.split(/\n+/).map((t) => t.replace(/^[-•]\s*/, '').trim()).filter(Boolean).map((t) => ({ t, c: [t.slice(0, 1800)] }));
  sidePlayer = new Player({ getPage: async (n) => (n === 1 ? paras : []), pageCount: () => 1, audio: $('#audioEl'), keepAlive: null });
  if (player.engines.claude) sidePlayer.attachClaude(player.engines.claude.t);
  sidePlayer.engineName = player.engineName; sidePlayer.lang = 'pt'; sidePlayer.voiceKey = player.lang === 'pt' ? player.voiceKey : null; sidePlayer.rate = player.rate;
  sidePlayer.on('error', (m) => toast(typeof m === 'string' ? m : 'Falha ao ler o resumo'));
  sidePlayer.on('state', ({ state }) => status(state === 'playing' ? 'Lendo o resumo…' : state === 'loading' ? 'Preparando…' : ''));
  sidePlayer.play();
}

window.addEventListener('offline', () => toast('Sem internet: seus livros salvos neste aparelho continuam disponíveis.', 5000));

/* ---------------- início ---------------- */
function syncBadge() {
  $('#syncState').innerHTML = store.cloudOn ? '<i class="on"></i>Sincronizado na nuvem' : (window.__inArtifact && !store.cloudChecked ? '<i></i>Conectando à nuvem…' : '<i></i>Salvo neste aparelho');
}
store.onChange = (what) => {
  syncBadge();
  if (what === 'cloud' && window.__inArtifact && !store.cloudOn) $('#syncState').innerHTML = '<i></i>Salvo neste aparelho';
  if (curView === 'biblioteca') renderLibrary();
  if (curView === 'metricas') renderStats();
  if (curView === 'ajustes') renderSettings();
  if (curView === 'quadrinhos') renderShelf();
  if (what === 'cloud') { resumeCloud(); if (curView === 'hq' && !viewer.rec) route(); }
  if (what === 'cloud') { applyLook(); syncVoicePrefs(); if (curView === 'leitor' && !reader.book) route(); }
};

(async function boot() {
  store._booting = true;
  await store.init();
  applyLook();
  syncBadge();
  syncVoicePrefs();
  notes.ctx = { reader, player };
  study.ctx = { reader, notes, speakText };
  route();
  store._booting = false;
  ai.initAI().then(() => { if (curView === 'descobrir') renderDiscover(); });
  initVoice().then(() => { $('#micBtn').hidden = !voiceAvailable(); });
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { if (curView === 'ajustes') renderSettings(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (!S().theme) applyLook(); });
  if (window.__inArtifact) {
    try {
      const t = await window.claude.use('tts');
      if (t) { player.attachClaude(t); syncVoicePrefs(); if (curView === 'ajustes') renderSettings(); }
    } catch (e) {}
  } else if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) { reader.flushRead(); store.flushStats(); } });
  window.addEventListener('pagehide', () => { reader.flushRead(); store.flushStats(); });
})();
