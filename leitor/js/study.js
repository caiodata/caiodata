/* IA no livro: perguntar sem spoiler, resumo por capítulo e modo estudo (leitura guiada, quiz, mapa mental). */
import { store } from './store.js';
import { $, $$, esc, toast, openSheet, sheetTabs, richText } from './ui.js';
import * as ai from './ai.js';

const CHAP = /^(cap[ií]tulo|chapter|parte|part|livro|book|pr[óo]logo|prologue|ep[íi]logo|epilogue|introdu[çc][ãa]o|introduction|pref[áa]cio|preface)\b|^([ivxlcdm]+|\d{1,3})[.)]?$/i;

export const study = {
  ctx: null, // {reader}
  chats: {}, ctl: null,

  /** Capítulos a partir dos títulos detectados; sem títulos, blocos de 10 páginas. */
  async chapters() {
    const { reader } = this.ctx;
    const n = reader.pdf.numPages;
    const marks = [];
    for (let p = 1; p <= n; p++) {
      const paras = reader.cache[p]; if (!paras) continue;
      paras.forEach((x, i) => { const t = x.t.trim(); if ((x.h && t.length < 90 && i < 3) || (CHAP.test(t) && t.length < 70)) { if (!marks.length || marks[marks.length - 1].start !== p) marks.push({ title: t.slice(0, 80), start: p }); } });
    }
    let list;
    if (marks.length >= 2) {
      if (marks[0].start > 1) marks.unshift({ title: 'Início', start: 1 });
      list = marks.map((m, i) => ({ ...m, end: (marks[i + 1] ? marks[i + 1].start - 1 : n) })).filter((c) => c.end >= c.start);
    } else {
      list = []; for (let s = 1; s <= n; s += 10) list.push({ title: `Páginas ${s}–${Math.min(n, s + 9)}`, start: s, end: Math.min(n, s + 9) });
    }
    return list;
  },
  async current() { const list = await this.chapters(); const p = this.ctx.reader.page; return { list, cur: list.find((c) => p >= c.start && p <= c.end) || list[0] }; },
  async text(from, to, max = 160000) {
    const { reader } = this.ctx;
    let out = '';
    for (let p = from; p <= to; p++) {
      const paras = await reader.getPage(p);
      if (paras.length) out += `\n[p. ${p}]\n` + paras.map((x) => x.t).join('\n');
    }
    if (out.length > max) out = out.slice(0, 30000) + '\n[…]\n' + out.slice(-(max - 30000));
    return out.trim();
  },
  abort() { if (this.ctl) { this.ctl.abort(); this.ctl = null; } },

  open(tab = 'ask') {
    const { reader } = this.ctx;
    openSheet('IA do livro', { wide: true, onClose: () => this.abort() });
    sheetTabs([['ask', 'Perguntar'], ['summary', 'Resumo'], ['guide', 'Leitura guiada'], ['quiz', 'Quiz'], ['map', 'Mapa mental']], tab, (t) => this.show(t));
    this.show(tab);
  },
  async show(tab) {
    this.abort();
    const body = $('#sheetBody');
    if (!ai.aiAvailable()) { body.innerHTML = `<div class="ai-off"><p>${esc(ai.NO_AI)}</p></div>`; return; }
    if (tab === 'ask') return this.askView(body);
    const { list, cur } = await this.current();
    body.innerHTML = `
      <div class="row-field"><label for="chapSel">Capítulo</label>
      <select id="chapSel" class="glass select">${list.map((c, i) => `<option value="${i}" ${c === cur ? 'selected' : ''}>${esc(c.title)} · p. ${c.start}–${c.end}</option>`).join('')}</select></div>
      <div id="aiOut" class="ai-out"></div>`;
    const run = () => this.runTool(tab, list[+$('#chapSel').value]);
    $('#chapSel').onchange = run;
    run();
  },

  async runTool(tab, chap) {
    this.abort();
    const { reader } = this.ctx;
    const out = $('#aiOut');
    const spoiler = chap.start > reader.furthest();
    if (spoiler) {
      out.innerHTML = `<p class="muted">Você ainda não chegou neste capítulo (começa na p. ${chap.start}). Para evitar spoilers, eu só trabalho com o que você já leu.</p><button class="btn glass sm" id="aiAnyway">Mostrar mesmo assim</button>`;
      $('#aiAnyway').onclick = () => { reader.allowAhead = true; this.runTool(tab, chap); };
      if (!reader.allowAhead) return;
    }
    out.innerHTML = '<p class="muted thinking">Lendo o capítulo e pensando…</p>';
    const text = await this.text(chap.start, chap.end, 90000);
    if (!text) { out.innerHTML = '<p class="muted">Este trecho não tem texto selecionável.</p>'; return; }
    this.ctl = new AbortController();
    const signal = this.ctl.signal;
    const book = reader.book;
    const stream = ({ text }) => { out.innerHTML = richText(text); };
    try {
      if (tab === 'summary') {
        await ai.summarize(book, chap.title, text, stream, signal);
        out.insertAdjacentHTML('beforeend', `<div class="ai-acts"><button class="btn glass sm" id="aiListen">Ouvir resumo</button><button class="btn glass sm" id="aiSave">Salvar como nota</button></div>`);
        const summaryText = out.innerText;
        $('#aiListen').onclick = () => this.ctx.speakText(summaryText);
        $('#aiSave').onclick = async () => { await this.ctx.notes.add({ type: 'note', color: 'green', page: chap.start, para: 0, chunk: 0, endPara: 0, endChunk: 0, text: `Resumo — ${chap.title}`, note: summaryText }); toast('Resumo salvo nas anotações'); };
      }
      if (tab === 'guide') await ai.guide(book, chap.title, text, stream, signal);
      if (tab === 'quiz') this.quizView(out, await ai.quiz(book, chap.title, text, signal));
      if (tab === 'map') this.mapView(out, await ai.mindmap(book, chap.title, text, signal));
    } catch (e) {
      if (e.code === 'cancelled') return;
      out.innerHTML = (e.text ? richText(e.text) : '') + `<p class="muted">${esc(ai.errText(e))}</p><button class="btn glass sm" id="aiRetry">Tentar de novo</button>`;
      $('#aiRetry').onclick = () => this.runTool(tab, chap);
    }
  },

  askView(body) {
    const { reader } = this.ctx;
    const id = reader.book.id;
    const turns = this.chats[id] = this.chats[id] || [];
    const upTo = reader.furthest();
    body.innerHTML = `
      <p class="muted ai-note">Respostas só com base no que você já leu (até a p. ${upTo}). Nada de spoilers.</p>
      <div class="chat" id="chat">${turns.length ? '' : `<div class="sugg">${['Quem é esse personagem mesmo?', 'O que aconteceu até agora?', 'Explique a ideia principal deste capítulo', 'Onde a história se passa?'].map((s) => `<button class="chip glass" data-sugg="${esc(s)}">${esc(s)}</button>`).join('')}</div>`}</div>
      <form class="ask" id="askForm"><input id="askIn" type="text" autocomplete="off" placeholder="Pergunte sobre o livro…" aria-label="Pergunta"><button class="btn glass primary" id="askBtn">Perguntar</button></form>`;
    const chat = $('#chat');
    const bubble = (role, text) => { const d = document.createElement('div'); d.className = 'msg ' + role; d.innerHTML = role === 'assistant' ? richText(text) : esc(text); chat.append(d); chat.scrollTop = chat.scrollHeight; return d; };
    for (const t of turns) bubble(t.role, t.content);
    const send = async (q) => {
      q = q.trim(); if (!q) return;
      $('.sugg')?.remove();
      turns.push({ role: 'user', content: q }); bubble('user', q);
      const b = bubble('assistant', ''); b.innerHTML = '<span class="muted thinking">Pensando…</span>';
      $('#askIn').value = ''; $('#askBtn').disabled = true;
      this.ctl = new AbortController();
      try {
        const readText = await this.text(1, reader.furthest(), 170000);
        const recent = turns.slice(-12);
        const ans = await ai.ask(reader.book, readText, reader.furthest(), recent[0].role === 'user' ? recent : recent.slice(1), ({ text }) => { b.innerHTML = richText(text); chat.scrollTop = chat.scrollHeight; }, this.ctl.signal);
        turns.push({ role: 'assistant', content: ans });
      } catch (e) {
        if (e.code !== 'cancelled') b.innerHTML = (e.text ? richText(e.text) : '') + `<p class="muted">${esc(ai.errText(e))}</p>`;
        turns.pop();
      }
      $('#askBtn').disabled = false;
    };
    $('#askForm').onsubmit = (e) => { e.preventDefault(); send($('#askIn').value); };
    chat.onclick = (e) => { const s = e.target.closest('[data-sugg]'); if (s) send(s.dataset.sugg); };
  },

  quizView(out, qs) {
    qs = (Array.isArray(qs) ? qs : []).filter((q) => q && q.q && Array.isArray(q.options) && q.options.length >= 2);
    if (!qs.length) { out.innerHTML = '<p class="muted">Não consegui montar perguntas para este trecho.</p>'; return; }
    let i = 0, score = 0;
    const draw = () => {
      if (i >= qs.length) {
        const pct = score / qs.length;
        if (pct > (store.settings.quizBest || 0)) store.saveSettings({ quizBest: pct });
        out.innerHTML = `<div class="quiz-end"><b>${score} de ${qs.length}</b><p>${pct >= 0.8 ? 'Excelente — você domina este capítulo.' : pct >= 0.5 ? 'Bom! Vale revisar os pontos que errou.' : 'Que tal reler o capítulo com a leitura guiada?'}</p><button class="btn glass" id="qAgain">Refazer</button></div>`;
        $('#qAgain').onclick = () => { i = 0; score = 0; draw(); };
        return;
      }
      const q = qs[i];
      out.innerHTML = `<div class="quiz"><span class="muted">Pergunta ${i + 1} de ${qs.length}</span><h4>${esc(q.q)}</h4>
        ${q.options.map((o, k) => `<button class="qopt" data-k="${k}">${esc(o)}</button>`).join('')}<div id="qWhy"></div></div>`;
      out.onclick = (e) => {
        const b = e.target.closest('.qopt'); if (!b || out.querySelector('.qopt.right')) return;
        const k = +b.dataset.k, right = +q.answer;
        $$('.qopt', out).forEach((x) => x.classList.add(+x.dataset.k === right ? 'right' : 'qdim'));
        if (k !== right) b.classList.add('wrong'); else score++;
        $('#qWhy').innerHTML = `<p>${k === right ? '✓ Certo.' : '✗ Não foi dessa vez.'} ${esc(q.why || '')}</p><button class="btn glass primary sm" id="qNext">${i + 1 < qs.length ? 'Próxima' : 'Ver resultado'}</button>`;
        $('#qNext').onclick = (ev) => { ev.stopPropagation(); i++; draw(); };
      };
    };
    draw();
  },

  mapView(out, m) {
    if (!m || !m.center || !Array.isArray(m.branches)) { out.innerHTML = '<p class="muted">Não consegui montar o mapa mental.</p>'; return; }
    out.innerHTML = `<div class="mmap"><div class="mm-center">${esc(m.center)}</div><div class="mm-branches">${m.branches.slice(0, 6).map((b, i) => `
      <div class="mm-b b${i % 6}"><b>${esc(b.label)}</b><ul>${(b.children || []).slice(0, 4).map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>`).join('')}</div></div>`;
  },
};
