/* Utilitários de interface compartilhados: seletores, avisos, diálogos, painel lateral e salvar arquivos. */
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const fmtMin = (s) => { const m = Math.round(s / 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0'); };
/** Texto simples com quebras de linha e tópicos "- " → HTML seguro. */
export function richText(t) {
  const lines = String(t || '').split('\n');
  let html = '', inList = false;
  for (const raw of lines) {
    const l = raw.trim();
    const li = l.match(/^[-•*]\s+(.*)/);
    if (li) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + inline(li[1]) + '</li>'; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (!l) continue;
    if (/^#{1,4}\s/.test(l)) html += '<h4>' + inline(l.replace(/^#+\s*/, '')) + '</h4>';
    else if (/^[^.!?]{2,60}:$/.test(l)) html += '<h4>' + inline(l) + '</h4>';
    else html += '<p>' + inline(l) + '</p>';
  }
  if (inList) html += '</ul>';
  return html;
}
function inline(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\s)\*(.+?)\*(?=\s|$|[.,;:!?])/g, '$1<i>$2</i>'); }

let toastT;
export function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms); }

export function modal({ title, html, actions }) {
  return new Promise((res) => {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = html || '';
    $('#modalActions').innerHTML = (actions || []).map((a, i) => `<button class="btn glass ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}" data-i="${i}">${esc(a.label)}</button>`).join('');
    const m = $('#modal'); m.hidden = false;
    const done = (v) => { m.hidden = true; m.onclick = null; document.removeEventListener('keydown', onKey); res(v); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    document.addEventListener('keydown', onKey);
    m.onclick = (e) => {
      if (e.target === m) return done(null);
      const b = e.target.closest('[data-i]'); if (b) done(actions[+b.dataset.i].value);
      const mb = e.target.closest('[data-v]'); if (mb) done(mb.dataset.v);
    };
    setTimeout(() => ($('#modalBody input,#modalBody textarea') || $('#modalActions button:last-child'))?.focus(), 30);
  });
}

/* Painel lateral (computador) / folha inferior (celular) — um por vez. */
let sheetClose = null;
export function openSheet(title, { wide = false, onClose } = {}) {
  closeSheet();
  const s = $('#sheet');
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = '';
  $('#sheetTabs').innerHTML = '';
  $('#sheetTabs').hidden = true;
  s.classList.toggle('wide', wide);
  s.hidden = false;
  requestAnimationFrame(() => s.classList.add('open'));
  sheetClose = onClose || null;
  return $('#sheetBody');
}
export function closeSheet() {
  const s = $('#sheet');
  if (s.hidden) return;
  s.classList.remove('open'); s.hidden = true;
  const f = sheetClose; sheetClose = null; f && f();
}
export function sheetTabs(tabs, active, onPick) {
  const t = $('#sheetTabs');
  t.hidden = false;
  t.innerHTML = tabs.map(([k, l]) => `<button data-tab="${k}" class="${k === active ? 'active' : ''}">${esc(l)}</button>`).join('');
  t.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (!b) return; $$('#sheetTabs button').forEach((x) => x.classList.toggle('active', x === b)); onPick(b.dataset.tab); };
}

/* Salvar arquivo: capability `downloads` no Claude; link de download fora dele. */
let dl = null;
export async function saveFile(filename, data, mime) {
  if (window.__inArtifact) {
    try { dl = dl || await window.claude.use('downloads'); } catch (e) { dl = null; }
    if (dl) {
      try { await dl.save({ filename, data }); toast('Arquivo salvo'); return true; }
      catch (e) { if (e.code === 'declined') return false; if (e.code !== 'unavailable') { toast('Não foi possível salvar o arquivo'); return false; } }
    } else { toast('Salvar arquivos não está disponível nesta visualização.'); return false; }
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

/* Carrega um script de terceiros uma vez (jsPDF, por exemplo). */
const loaded = {};
export function loadScript(src) {
  if (!loaded[src]) loaded[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('Falha ao carregar ' + src)); }; document.head.append(s); });
  return loaded[src];
}

/* Pinça (dois dedos) e pinça do trackpad no Safari. Chama start(x, y), move(escala, x, y) e end(escala, x, y). */
export function attachPinch(el, { start, move, end, enabled = () => true }) {
  let p = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || !enabled()) return;
    const [x, y] = mid(e.touches);
    p = { d0: Math.max(10, dist(e.touches)), x, y, s: 1 };
    start && start(x, y);
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!p || p.g || e.touches.length !== 2) return;
    e.preventDefault(); // a pinça é nossa: não deixa o navegador dar zoom na página inteira
    const [x, y] = mid(e.touches);
    p.s = dist(e.touches) / p.d0; p.x = x; p.y = y;
    move && move(p.s, x, y);
  }, { passive: false });
  const fin = (e) => { if (!p || p.g || e.touches.length >= 2) return; const q = p; p = null; end && end(q.s, q.x, q.y); };
  el.addEventListener('touchend', fin);
  el.addEventListener('touchcancel', fin);
  // Safari no Mac (trackpad); no iPhone a pinça já vem pelos eventos de toque acima
  el.addEventListener('gesturestart', (e) => { e.preventDefault(); if (p || !enabled()) return; p = { g: true, x: e.clientX, y: e.clientY, s: 1 }; start && start(p.x, p.y); });
  el.addEventListener('gesturechange', (e) => { e.preventDefault(); if (!p || !p.g) return; p.s = e.scale; move && move(p.s, p.x, p.y); });
  el.addEventListener('gestureend', (e) => { e.preventDefault(); if (!p || !p.g) return; const q = p; p = null; end && end(q.s, q.x, q.y); });
}
