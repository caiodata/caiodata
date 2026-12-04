/* IA no livro: perguntar sem spoiler, resumo por capítulo e modo estudo (leitura guiada, quiz, mapa mental). */
import { store, local } from './store.js';
import { $, $$, esc, toast, openSheet, sheetTabs, richText } from './ui.js';
import * as ai from './ai.js';

const CHAP = /^(cap[ií]tulo|chapter|parte|part|livro|book|pr[óo]logo|prologue|ep[íi]logo|epilogue|introdu[çc][ãa]o|introduction|pref[áa]cio|preface)\b|^([ivxlcdm]+|\d{1,3})[.)]?$/i;

export const study = {
  ctx: null, // {reader}
  chats: {}, ctl: null,

  /** Capítulos a partir dos títulos detectados; sem títulos, blocos de 10 páginas. */
  async chapters() {
    const { reader } = this.ctx;
    const n = reader.doc.numPages;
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

  /* ---------- memória econômica do livro ---------- */
  /** Divide as páginas já lidas antes do capítulo atual em trechos de ~15–50 mil caracteres, cortando de preferência no início de capítulos. */
  async segments(endPage) {
    const { reader } = this.ctx;
    const { list } = await this.current();
    const starts = new Set(list.map((c) => c.start));
    const segs = []; let cur = null;
    for (let p = 1; p <= endPage; p++) {
      const len = (await reader.getPage(p)).reduce((n, x) => n + x.t.length, 0);
      if (cur && ((cur.chars >= 15000 && starts.has(p)) || cur.chars >= 50000)) { segs.push(cur); cur = null; }
      if (!cur) cur = { start: p, end: p, chars: 0, title: (list.find((c) => c.start === p) || {}).title || '' };
      cur.end = p; cur.chars += len;
    }
    if (cur && cur.chars > 0) segs.push(cur);
    return segs;
  },
  async memoryFor(segs, onProgress, signal) {
    const { reader } = this.ctx;
    const key = 'mem:' + reader.book.id;
    const mem = (await local.get('kv', key)) || {};
    const missing = segs.filter((g) => !mem[`${g.start}-${g.end}`]);
    let done = segs.length - missing.length;
    onProgress && onProgress(done, segs.length);
    // dois por vez, para não estourar o limite de chamadas
    for (let i = 0; i < missing.length; i += 2) {
      await Promise.all(missing.slice(i, i + 2).map(async (g) => {
        const label = (g.title ? g.title + ', ' : '') + `páginas ${g.start}–${g.end}`;
        mem[`${g.start}-${g.end}`] = await ai.memory(reader.book, label, await this.text(g.start, g.end, 60000), signal);
        done++; onProgress && onProgress(done, segs.length);
      }));
      await local.put('kv', key, mem);
    }
    return segs.map((g) => ({ ...g, summary: mem[`${g.start}-${g.end}`] }));
  },
  /** Parágrafos já lidos que mais combinam com a pergunta (nomes, termos), fora do capítulo atual. */
  async snippets(query, endPage, budget) {
    const { reader } = this.ctx;
    const STOP = /^(que|quem|qual|quais|como|onde|quando|porque|porqu[eê]|esse|essa|este|esta|isso|aquele|aquela|mesmo|mesma|sobre|livro|cap[ií]tulo|personagem|aconteceu|acontece|explique|explica|ainda|então|agora|depois|antes|para|pelo|pela|com|sem|mais|menos|muito|what|who|which|where|when|this|that|about|with)$/i;
    const words = [...new Set((query.match(/[\p{L}\p{M}'-]{4,}/gu) || []).filter((w) => !STOP.test(w)).map((w) => w.toLowerCase()))];
    if (!words.length || endPage < 1) return '';
    const hits = [];
    for (let p = 1; p <= endPage; p++) {
      for (const x of await reader.getPage(p)) {
        const t = x.t.toLowerCase();
        let score = 0; for (const w of words) if (t.includes(w)) score += /^[A-ZÀ-Ý]/.test(query.match(new RegExp(w, 'i'))?.[0] || '') ? 3 : 1;
        if (score) hits.push({ p, t: x.t, score });
      }
    }
    hits.sort((a, b) => b.score - a.score || a.p - b.p);
    const pick = []; let used = 0;
    for (const h of hits) { const t = h.t.length > 900 ? h.t.slice(0, 900) + '…' : h.t; if (used + t.length > budget) break; pick.push({ ...h, t }); used += t.length; }
    pick.sort((a, b) => a.p - b.p);
    return pick.map((h) => `[p. ${h.p}] ${h.t}`).join('\n');
  },
  async economicContext(question, onProgress, signal) {
    const { reader } = this.ctx;
    const upTo = reader.furthest();
    const { cur } = await this.current();
    // capítulo atual: do início dele até onde a pessoa leu (no máximo as últimas ~16 mil letras)
    const chStart = Math.min(cur ? cur.start : 1, upTo);
    let chapterText = await this.text(chStart, upTo, 1e9);
    if (chapterText.length > 16000) chapterText = '[…]\n' + chapterText.slice(-16000);
    const segs = chStart > 1 ? await this.memoryFor(await this.segments(chStart - 1), onProgress, signal) : [];
    const snips = await this.snippets(question, chStart - 1, 6000);
    return (segs.length ? `## RESUMOS DOS TRECHOS ANTERIORES\n${segs.map((g) => `[p. ${g.start}–${g.end}${g.title ? ' · ' + g.title : ''}] ${g.summary}`).join('\n')}\n\n` : '') +
      (snips ? `## TRECHOS RELEVANTES (literais)\n${snips}\n\n` : '') +
      `## CAPÍTULO ATUAL ATÉ A P. ${upTo}${cur && cur.title ? ' · ' + cur.title : ''}\n${chapterText}`;
  },

  askView(body) {
    const { reader } = this.ctx;
    const id = reader.book.id;
    const turns = this.chats[id] = this.chats[id] || [];
    const upTo = reader.furthest();
    const eco = store.settings.askMode !== 'full';
    body.innerHTML = `
      <div class="ask-top"><p class="muted ai-note">Respostas só com base no que você já leu (até a p. ${upTo}). Nada de spoilers.</p>
        <div class="seg glass small" role="group" aria-label="Contexto enviado à IA"><button data-am="eco" class="${eco ? 'active' : ''}">Econômico</button><button data-am="full" class="${eco ? '' : 'active'}">Completo</button></div></div>
      <p class="hint am-note">${eco ? 'Econômico: envia resumos do que você já leu, os trechos ligados à pergunta e o capítulo atual. Gasta bem menos uso do Claude; os resumos são feitos uma vez e ficam guardados.' : 'Completo: envia todo o texto já lido a cada pergunta. Máxima fidelidade, mas consome bem mais uso do Claude em livros longos.'}</p>
      <div class="chat" id="chat">${turns.length ? '' : `<div class="sugg">${['Quem é esse personagem mesmo?', 'O que aconteceu até agora?', 'Explique a ideia principal deste capítulo', 'Onde a história se passa?'].map((s) => `<button class="chip glass" data-sugg="${esc(s)}">${esc(s)}</button>`).join('')}</div>`}</div>
      <form class="ask" id="askForm"><input id="askIn" type="text" autocomplete="off" placeholder="Pergunte sobre o livro…" aria-label="Pergunta"><button class="btn glass primary" id="askBtn">Perguntar</button></form>`;
    body.querySelector('.ask-top').onclick = (e) => { const b = e.target.closest('[data-am]'); if (!b) return; store.saveSettings({ askMode: b.dataset.am }); this.askView(body); };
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
      const economic = store.settings.askMode !== 'full';
      try {
        let context;
        if (economic) {
          // a busca de trechos usa a pergunta e as últimas falas (para "ele", "ela" etc. continuarem fazendo sentido)
          const recentText = turns.slice(-4).map((t) => t.content).join(' ');
          context = await this.economicContext(recentText, (d, n) => { if (d < n) b.innerHTML = `<span class="muted thinking">Preparando a memória do livro (${d}/${n})… só na primeira vez</span>`; }, this.ctl.signal);
          b.innerHTML = '<span class="muted thinking">Pensando…</span>';
        } else context = await this.text(1, reader.furthest(), 170000);
        const recent = turns.slice(economic ? -6 : -12);
        const ans = await ai.ask(reader.book, context, reader.furthest(), recent[0].role === 'user' ? recent : recent.slice(1), ({ text }) => { b.innerHTML = richText(text); chat.scrollTop = chat.scrollHeight; }, this.ctl.signal, economic);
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
