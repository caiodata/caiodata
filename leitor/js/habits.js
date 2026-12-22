/* Hábito e motivação: metas diárias, sequências, ritmo, gêneros, desafios, conquistas e retrospectiva anual. */
import { store, dayKey } from './store.js';
import { esc, fmtMin } from './ui.js';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTHS_FULL = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function sumDay(k) {
  const day = store.stats.days[k]; const o = { l: 0, r: 0, p: 0, books: {}, pomo: 0, h: {} };
  if (!day) return o;
  for (const [id, r] of Object.entries(day.b || {})) { o.l += r.l || 0; o.r += r.r || 0; o.p += (r.p || []).length; o.books[id] = r; }
  o.pomo = day.pomo || 0; o.h = day.h || {};
  return o;
}
export const goal = () => ({ type: 'minutes', value: 20, ...(store.settings.goal || {}) });
export function goalProgress(k = dayKey()) {
  const g = goal(), s = sumDay(k);
  const done = g.type === 'pages' ? s.p : Math.floor((s.l + s.r) / 60);
  return { done, target: g.value, pct: Math.min(1, done / g.value), met: done >= g.value, type: g.type };
}
const active = (k) => { const s = sumDay(k); return s.l + s.r > 60 || s.p > 0; };
export function streak(useGoal = true) {
  const ok = (k) => useGoal ? goalProgress(k).met : active(k);
  let n = 0; const d = new Date();
  if (!ok(dayKey(d))) d.setDate(d.getDate() - 1);
  while (ok(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
export function bestStreak(filter = () => true) {
  const keys = Object.keys(store.stats.days).filter((k) => active(k) && filter(k)).sort();
  let best = 0, run = 0, prev = null;
  for (const k of keys) {
    const d = new Date(k + 'T12:00:00');
    run = prev && (d - prev) / 86400000 < 1.5 ? run + 1 : 1;
    best = Math.max(best, run); prev = d;
  }
  return best;
}
export function totals(filter = () => true) {
  const t = { l: 0, r: 0, p: 0, pomo: 0, days: 0, byBook: {}, byMonth: Array(12).fill(0), byHour: Array(24).fill(0) };
  for (const k of Object.keys(store.stats.days)) {
    if (!filter(k)) continue;
    const s = sumDay(k);
    t.l += s.l; t.r += s.r; t.p += s.p; t.pomo += s.pomo; if (s.l + s.r > 60 || s.p) t.days++;
    t.byMonth[+k.slice(5, 7) - 1] += s.l + s.r;
    for (const [h, v] of Object.entries(s.h)) t.byHour[+h] += v;
    for (const [id, r] of Object.entries(s.books)) { const o = t.byBook[id] = t.byBook[id] || { l: 0, r: 0, p: 0 }; o.l += r.l || 0; o.r += r.r || 0; o.p += (r.p || []).length; }
  }
  return t;
}
export function byGenre(t) {
  const g = {};
  for (const [id, o] of Object.entries(t.byBook)) { const b = store.books.get(id); const k = (b && b.genre) || 'Sem gênero'; g[k] = (g[k] || 0) + o.l + o.r; }
  return Object.entries(g).sort((a, b) => b[1] - a[1]);
}
/** Ritmo: páginas por hora nas últimas 4 semanas. */
export function pace() {
  const since = new Date(); since.setDate(since.getDate() - 28); const sk = dayKey(since);
  const t = totals((k) => k >= sk);
  const hours = (t.l + t.r) / 3600;
  return { pph: hours > 0.05 ? t.p / hours : 0, minsPerDay: (t.l + t.r) / 60 / 28 };
}
export function finishedIn(year, month) {
  return [...store.books.values()].filter((b) => b.kind !== 'comic' && b.finished && b.finishedAt && new Date(b.finishedAt).getFullYear() === year && (month == null || new Date(b.finishedAt).getMonth() === month));
}

/* ---------- conquistas ---------- */
export function achievements(noteCounts) {
  const all = totals();
  const books = [...store.books.values()].filter((b) => b.kind !== 'comic');
  const done = books.filter((b) => b.finished).length;
  const langs = new Set(books.map((b) => b.lang).filter(Boolean));
  const maxDay = Math.max(0, ...Object.keys(store.stats.days).map((k) => { const s = sumDay(k); return s.l + s.r; }));
  const night = all.byHour.slice(0, 5).some((v) => v > 0), morning = all.byHour.slice(5, 8).some((v) => v > 0);
  const best = bestStreak();
  const quiz = store.settings.quizBest || 0;
  const A = [
    ['primeiro', 'Primeira estante', 'Adicionou o primeiro livro', books.length >= 1, Math.min(1, books.length)],
    ['fim', 'Fim!', 'Concluiu um livro', done >= 1, Math.min(1, done)],
    ['cinco', 'Leitor voraz', 'Concluiu 5 livros', done >= 5, done / 5],
    ['dez', 'Biblioteca viva', 'Concluiu 10 livros', done >= 10, done / 10],
    ['seq7', 'Uma semana inteira', '7 dias seguidos lendo ou ouvindo', best >= 7, best / 7],
    ['seq30', 'Hábito formado', '30 dias seguidos', best >= 30, best / 30],
    ['ouvinte', 'Ouvido de ouro', '10 horas ouvindo audiolivros', all.l >= 36000, all.l / 36000],
    ['mil', 'Mil páginas', '1.000 páginas lidas', all.p >= 1000, all.p / 1000],
    ['maratona', 'Maratona', '2 horas com livros num só dia', maxDay >= 7200, maxDay / 7200],
    ['coruja', 'Coruja', 'Leu ou ouviu entre meia-noite e 5h', night, night ? 1 : 0],
    ['madruga', 'Madrugador', 'Leu ou ouviu entre 5h e 8h', morning, morning ? 1 : 0],
    ['anota', 'Marca-texto', '10 anotações', noteCounts.total >= 10, noteCounts.total / 10],
    ['citacoes', 'Colecionador de frases', '5 citações favoritas', noteCounts.quote >= 5, noteCounts.quote / 5],
    ['estudo', 'Nota 10', 'Acertou 80% ou mais num quiz do modo estudo', quiz >= 0.8, quiz / 0.8],
    ['foco', 'Foco total', '5 pomodoros de leitura', all.pomo >= 5, all.pomo / 5],
    ['poliglota', 'Poliglota', 'Livros em dois idiomas ou mais', langs.size >= 2, langs.size / 2],
  ];
  return A.map(([key, name, desc, ok, prog]) => ({ key, name, desc, ok, prog: Math.max(0, Math.min(1, prog || 0)) }));
}
const ICONS = {
  primeiro: 'M5 4h4v16H5zM10 4h4v16h-4zM15.5 4.6l3.8-1 3.7 15.4-3.8 1z', fim: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  cinco: 'M4 5h4v15H4zm6 0h4v15h-4zm6 0h4v15h-4z', dez: 'M3 19h18v2H3zM5 5h3v12H5zm5-2h3v14h-3zm5 4h3v10h-3z',
  seq7: 'M13 2 4 14h7l-1 8 9-12h-7z', seq30: 'M12 2c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-5 3-7 0 3 2 4 3 4 0-3-1-5 0-8z',
  ouvinte: 'M12 3a9 9 0 0 0-9 9v7a2 2 0 0 0 2 2h2v-8H5v-1a7 7 0 0 1 14 0v1h-2v8h2a2 2 0 0 0 2-2v-7a9 9 0 0 0-9-9z',
  mil: 'M6 2h9l5 5v15H6zm8 1.5V8h4.5z', maratona: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 5v5l4 2-1 1.7-5-2.7V7z',
  coruja: 'M12.3 3a8.5 8.5 0 1 0 8.7 10.6A7 7 0 0 1 12.3 3z', madruga: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zm0 19h2v3h-2zM1 11h3v2H1zm19 0h3v2h-3z',
  anota: 'M3 17.2V21h3.8l11-11-3.8-3.8zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8z',
  citacoes: 'M6 17h3l2-4V7H5v6h3zm8 0h3l2-4V7h-6v6h3z', estudo: 'M12 3 1 9l11 6 9-4.9V17h2V9z M5 13.2v4L12 21l7-3.8v-4L12 17z',
  foco: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm0 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  poliglota: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-3a15 15 0 0 0-1.3-3.6A8 8 0 0 1 18.9 8zM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.8 1.9-4zM4.3 14a8 8 0 0 1 0-4h3.4a16 16 0 0 0 0 4zm.8 2h3a15 15 0 0 0 1.3 3.6A8 8 0 0 1 5.1 16zm3-8h-3a8 8 0 0 1 4.3-3.6A15 15 0 0 0 8.1 8zM12 20c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.8-1.9 4zm2.3-6H9.7a14 14 0 0 1 0-4h4.6a14 14 0 0 1 0 4zm.3 5.6a15 15 0 0 0 1.3-3.6h3a8 8 0 0 1-4.3 3.6zM16.3 14a16 16 0 0 0 0-4h3.4a8 8 0 0 1 0 4z',
};
export function achievementsHtml(list) {
  const got = list.filter((a) => a.ok).length;
  return `<p class="muted" style="margin:-6px 0 14px">${got} de ${list.length} conquistadas</p><div class="ach">${list.map((a) => `
    <div class="ach-i ${a.ok ? 'ok' : ''}" title="${esc(a.desc)}">
      <span class="ach-b"><svg viewBox="0 0 24 24"><path d="${ICONS[a.key]}"/></svg></span>
      <b>${esc(a.name)}</b><small>${esc(a.desc)}</small>
      ${a.ok ? '' : `<span class="meter"><i style="width:${Math.round(a.prog * 100)}%"></i></span>`}
    </div>`).join('')}</div>`;
}

/* ---------- desafios ---------- */
export function challenges() {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const mk = `${y}-${String(m + 1).padStart(2, '0')}`;
  const t = totals((k) => k.startsWith(mk));
  const fin = finishedIn(y, m).length, finY = finishedIn(y).length;
  const yearGoal = store.settings.yearGoal || 12;
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  return [
    { name: `Desafio ${y}: ${yearGoal} livros`, now: finY, target: yearGoal, unit: 'livros', edit: 'year' },
    { name: `300 páginas em ${MONTHS_FULL[m]}`, now: t.p, target: 300, unit: 'páginas' },
    { name: `10 horas de audiolivro em ${MONTHS_FULL[m]}`, now: Math.floor(t.l / 3600 * 10) / 10, target: 10, unit: 'h' },
    { name: `Concluir 2 livros em ${MONTHS_FULL[m]}`, now: fin, target: 2, unit: 'livros' },
    { name: `Ler em ${Math.min(20, daysInMonth)} dias do mês`, now: t.days, target: Math.min(20, daysInMonth), unit: 'dias' },
  ];
}
export function challengesHtml(list) {
  return list.map((c) => {
    const pct = Math.min(100, Math.round(c.now / c.target * 100));
    return `<div class="chal ${pct >= 100 ? 'done' : ''}"><div class="chal-top"><b>${esc(c.name)}</b>${c.edit ? '<button class="chip glass" data-edit-year>Alterar</button>' : ''}<span>${String(c.now).replace('.', ',')} / ${c.target} ${c.unit}</span></div><div class="meter"><i style="width:${pct}%"></i></div></div>`;
  }).join('');
}

/* ---------- retrospectiva ---------- */
export function retrospective(year, noteCountYear) {
  const t = totals((k) => k.startsWith(String(year)));
  const fin = finishedIn(year);
  const top = Object.entries(t.byBook).sort((a, b) => (b[1].l + b[1].r) - (a[1].l + a[1].r))[0];
  const topBook = top ? store.books.get(top[0]) : null;
  const g = byGenre(t)[0];
  const maxM = Math.max(1, ...t.byMonth);
  const bestM = t.byMonth.indexOf(Math.max(...t.byMonth));
  const bestH = t.byHour.indexOf(Math.max(...t.byHour));
  const empty = t.l + t.r < 60;
  return `
    <div class="retro">
      <div class="retro-hero">
        <span class="muted">Retrospectiva</span>
        <b>${year}</b>
        <p>${empty ? 'Quando você ler ou ouvir, sua retrospectiva aparece aqui.' : `Você passou <b>${fmtMin(t.l + t.r)}</b> com livros, em <b>${t.days}</b> ${t.days === 1 ? 'dia' : 'dias'}.`}</p>
      </div>
      <div class="retro-grid">
        <div><b>${t.p.toLocaleString('pt-BR')}</b><span>páginas</span></div>
        <div><b>${fmtMin(t.l)}</b><span>ouvindo</span></div>
        <div><b>${fin.length}</b><span>${fin.length === 1 ? 'livro concluído' : 'livros concluídos'}</span></div>
        <div><b>${bestStreak((k) => k.startsWith(String(year)))}</b><span>maior sequência</span></div>
        <div><b>${noteCountYear}</b><span>anotações</span></div>
        <div><b>${t.pomo}</b><span>pomodoros</span></div>
      </div>
      ${empty ? '' : `<ul class="retro-facts">
        ${topBook ? `<li>Livro do ano: <b>${esc(topBook.title)}</b> (${fmtMin(top[1].l + top[1].r)})</li>` : ''}
        ${g && g[1] > 0 ? `<li>Gênero mais lido: <b>${esc(g[0])}</b></li>` : ''}
        <li>Mês mais ativo: <b>${MONTHS_FULL[bestM]}</b></li>
        ${t.byHour.some((v) => v) ? `<li>Seu horário favorito: <b>${bestH}h–${(bestH + 1) % 24}h</b></li>` : ''}
        ${fin.length ? `<li>Concluídos: ${fin.map((b) => esc(b.title)).join(', ')}</li>` : ''}
      </ul>`}
      <div class="months">${t.byMonth.map((v, i) => `<div class="mo"><div class="col"><i style="height:${(v / maxM * 100).toFixed(1)}%"></i></div><span>${MONTHS[i]}</span></div>`).join('')}</div>
    </div>`;
}

export function genresHtml(t) {
  const g = byGenre(t).filter(([, v]) => v > 0);
  if (!g.length) return '<p class="muted">Defina o gênero de cada livro (menu ⋯ do livro) para ver seus gêneros mais lidos.</p>';
  const max = g[0][1];
  return g.slice(0, 7).map(([k, v]) => `<div class="hrow"><span>${esc(k)}</span><div class="hbar"><i style="width:${(v / max * 100).toFixed(1)}%"></i></div><b>${fmtMin(v)}</b></div>`).join('');
}

export function ringSvg(pct, size = 64, stroke = 7) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}" class="ring-bg"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}" stroke-linecap="round" class="ring-fg" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
}
