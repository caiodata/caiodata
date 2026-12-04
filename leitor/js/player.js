/* Player de audiolivro: percorre o livro trecho a trecho e fala com um de três motores.
   - neural: voz Piper gerada no aparelho e tocada num <audio> (continua com a tela bloqueada)
   - system: vozes do sistema (speechSynthesis)
   - claude: voz do Claude (capability tts, quando o app roda como artefato no navegador do computador) */

const PIPER_VOICES = [
  { key: 'pt_BR-faber-medium', path: 'pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx', lang: 'pt', name: 'Faber — português (BR), masculina', size: '63 MB' },
  { key: 'pt_BR-edresson-low', path: 'pt/pt_BR/edresson/low/pt_BR-edresson-low.onnx', lang: 'pt', name: 'Edresson — português (BR), leve', size: '63 MB' },
  { key: 'en_US-lessac-medium', path: 'en/en_US/lessac/medium/en_US-lessac-medium.onnx', lang: 'en', name: 'Lessac — English (US), female', size: '63 MB' },
  { key: 'en_US-hfc_female-medium', path: 'en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx', lang: 'en', name: 'HFC — English (US), female', size: '63 MB' },
  { key: 'en_US-ryan-medium', path: 'en/en_US/ryan/medium/en_US-ryan-medium.onnx', lang: 'en', name: 'Ryan — English (US), male', size: '63 MB' },
  { key: 'es_MX-claude-high', path: 'es/es_MX/claude/high/es_MX-claude-high.onnx', lang: 'es', name: 'Claude — español (MX)', size: '63 MB' },
];
const CLAUDE_VOICES = [
  { key: 'buttery', name: 'Buttery — calorosa (padrão)' },
  { key: 'airy', name: 'Airy — leve' },
  { key: 'glassy', name: 'Glassy — clara' },
  { key: 'rounded', name: 'Rounded — suave' },
];
/* Voz embutida nos arquivos do app (pasta voice/): funciona dentro do Claude, sem acesso à internet externa. */
// O modelo (63 MB) e os dados de pronúncia ficam como assets do artefato, em zips sem compressão.
const EMBEDDED = {
  'pt_BR-faber-medium': { config: 'faber.onnx.json', parts: ['/_blob/9cdce83f89384906ecf7ee71949b5c28', '/_blob/ebe61d6bc30fbd82f5891f195b86830e', '/_blob/97eadfb28b7858403c115cd414248f9b'], size: 63201294 },
  'en_US-lessac-medium': { config: 'lessac.onnx.json', parts: ['/_blob/bb9ab734f0ce4aa081fb1addc3c80a31', '/_blob/e8cc61a362bbaa095b27b1a9b98b1969', '/_blob/63c7e1d38db5e684ad0cea0b63c365ab'], size: 63201294 },
};
const ESPEAK_ZIP = '/_blob/2465dd3b553d2a9f4a0a05b8973a914d';
export { PIPER_VOICES, CLAUDE_VOICES, EMBEDDED };

function silentWavUrl() {
  const rate = 8000, n = rate * 2, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, (i % 2) ? 1 : -1, true); // quase silêncio
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

class Cancelled extends Error { constructor() { super('cancelled'); this.cancelled = true; } }

/* ---------------- motor: vozes do sistema ---------------- */
class SystemEngine {
  constructor(player) { this.p = player; this.name = 'system'; this.poke = null; }
  static available() { return 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function'; }
  voices(lang) {
    const all = (speechSynthesis.getVoices() || []);
    const pref = lang === 'en' ? 'en' : lang === 'es' ? 'es' : 'pt';
    const list = all.filter((v) => v.lang && v.lang.toLowerCase().startsWith(pref));
    list.sort((a, b) => (/natural|neural|premium|enhanced|google/i.test(b.name) - /natural|neural|premium|enhanced|google/i.test(a.name)) || (b.lang.includes('BR') - a.lang.includes('BR')));
    return (list.length ? list : all).map((v) => ({ key: v.voiceURI, name: v.name + ' (' + v.lang + ')', local: v.localService }));
  }
  say(text) {
    return new Promise((res, rej) => {
      const u = new SpeechSynthesisUtterance(text);
      const all = speechSynthesis.getVoices();
      const want = this.p.voiceKey;
      const lang = this.p.lang;
      let v = all.find((x) => x.voiceURI === want);
      if (!v) v = all.find((x) => x.lang && x.lang.toLowerCase().startsWith(lang === 'en' ? 'en' : lang === 'es' ? 'es' : 'pt-br')) || all.find((x) => x.lang && x.lang.toLowerCase().startsWith(lang));
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = lang === 'en' ? 'en-US' : lang === 'es' ? 'es-ES' : 'pt-BR';
      u.rate = this.p.rate;
      this.cur = { rej };
      u.onstart = () => this.p._started();
      u.onend = () => { clearInterval(this.poke); this.cur = null; res(); };
      u.onerror = (e) => { clearInterval(this.poke); this.cur = null; (e.error === 'interrupted' || e.error === 'canceled') ? rej(new Cancelled()) : rej(new Error('Voz do sistema: ' + e.error)); };
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
      // vozes online do Chrome param depois de ~15 s sem este "cutucão"
      clearInterval(this.poke);
      if (v && !v.localService) this.poke = setInterval(() => { if (speechSynthesis.speaking && !speechSynthesis.paused) { speechSynthesis.pause(); speechSynthesis.resume(); } }, 9000);
    });
  }
  pause() { this.stop(); }
  stop() { clearInterval(this.poke); if (this.cur) { const r = this.cur.rej; this.cur = null; r(new Cancelled()); } try { speechSynthesis.cancel(); } catch (e) {} }
  setRate() {}
}

/* ---------------- motor: voz neural no aparelho ---------------- */
class NeuralEngine {
  constructor(player) {
    this.p = player; this.name = 'neural';
    this.audio = player.audio; this.cache = new Map(); this.ready = new Map(); this.pending = new Map(); this.seq = 0; this.worker = null; this.loadedKey = null;
  }
  static available() { return !!window.Worker && typeof WebAssembly === 'object'; }
  voices(lang) {
    // dentro do Claude só a voz embutida no app (a rede externa é bloqueada)
    if (window.__inArtifact) {
      const emb = PIPER_VOICES.filter((v) => EMBEDDED[v.key]);
      emb.sort((a, b) => (b.lang === lang) - (a.lang === lang));
      return emb.map((v) => ({ key: v.key, name: v.name + ' · embutida no app' }));
    }
    const l = PIPER_VOICES.filter((v) => v.lang === lang);
    return (l.length ? l : PIPER_VOICES).map((v) => ({ key: v.key, name: v.name + ' · ' + v.size }));
  }
  _w() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('./piper-worker.js', import.meta.url));
    if (window.__inArtifact) {
      const base = new URL('../voice/', import.meta.url).href;
      const local = {};
      const abs = (p) => new URL(p, p.startsWith('/') ? location.href : base).href;
      for (const [k, v] of Object.entries(EMBEDDED)) local[k] = { config: abs(v.config), parts: v.parts.map(abs), size: v.size };
      this.worker.postMessage({ type: 'config', ort: base + 'ort/', ph: base + 'piper_phonemize', local, espeakZip: abs(ESPEAK_ZIP) });
    }
    this.worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') { this.p.emit('download', m); return; }
      const job = this.pending.get(m.id); if (!job) return;
      this.pending.delete(m.id);
      if (m.type === 'error') job.rej(m.message === 'cancelled' ? new Cancelled() : new Error(m.message));
      else if (m.type === 'audio') job.res(m.buf);
      else job.res(m);
    };
    this.worker.onerror = (e) => { for (const j of this.pending.values()) j.rej(new Error('Falha na voz neural: ' + (e.message || 'worker'))); this.pending.clear(); this.worker = null; };
    return this.worker;
  }
  _call(msg) {
    const id = ++this.seq;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this._w().postMessage({ ...msg, id }); });
  }
  async ensure() {
    const ok = this.voices(this.p.lang).map((v) => v.key);
    const key = this.p.voiceKey && ok.includes(this.p.voiceKey) ? this.p.voiceKey : ok[0];
    if (this.loadedKey === key) return;
    const v = PIPER_VOICES.find((x) => x.key === key);
    this.clearCache();
    await this._call({ type: 'load', key, path: v.path });
    this.loadedKey = key;
  }
  /* Cada trecho vira um WAV (ArrayBuffer). `ready` guarda os já gerados, para montar lotes sem esperar. */
  get(text) {
    if (!this.cache.has(text)) {
      const pr = this._call({ type: 'synth', text }).then((u) => { this.ready.set(text, u); return u; });
      pr.catch(() => { this.cache.delete(text); this.ready.delete(text); });
      this.cache.set(text, pr);
    }
    return this.cache.get(text);
  }
  isReady(text) { return this.ready.has(text); }
  forget(text) { this.cache.delete(text); this.ready.delete(text); }
  clearCache() {
    if (this.worker) this.worker.postMessage({ type: 'cancel' });
    this.cache.clear(); this.ready.clear();
  }
  static secs(buf) { return (buf.byteLength - 44) / 2 / new DataView(buf).getUint32(24, true); }
  /** Junta vários WAVs (mesmo formato) num só arquivo: menos trocas de arquivo = o celular não corta o áudio com a tela desligada. */
  static join(bufs) {
    const total = bufs.reduce((n, b) => n + b.byteLength - 44, 0);
    const out = new Uint8Array(44 + total);
    out.set(new Uint8Array(bufs[0], 0, 44));
    const v = new DataView(out.buffer);
    v.setUint32(4, 36 + total, true); v.setUint32(40, total, true);
    let o = 44; for (const b of bufs) { out.set(new Uint8Array(b, 44), o); o += b.byteLength - 44; }
    return out.buffer;
  }
  _src(url, loop) {
    const a = this.audio;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = url.startsWith('blob:') && url !== this.p.silent ? url : null;
    a.loop = !!loop; a.src = url;
    a.defaultPlaybackRate = this.p.rate; a.playbackRate = this.p.rate; a.preservesPitch = true;
    return a.play();
  }
  /** Enquanto o próximo trecho é gerado, toca silêncio no mesmo player: o áudio nunca "acaba", então o celular não suspende a página. */
  filler() { if (!this.fill) { this.fill = true; this._src(this.p.silent, true).catch(() => {}); } }
  /** Toca um lote de trechos como um único arquivo; avisa quando cada trecho começa (para destacar o texto). */
  playBatch(items, onIndex) {
    const bufs = items.map((x) => this.ready.get(x.text));
    const starts = []; let t = 0; for (const b of bufs) { starts.push(t); t += NeuralEngine.secs(b); }
    const a = this.audio;
    return new Promise((res, rej) => {
      let idx = 0;
      this.cur = { rej };
      const tick = () => { while (idx + 1 < starts.length && a.currentTime >= starts[idx + 1] - 0.05) { idx++; onIndex(idx); } };
      a.ontimeupdate = tick;
      a.onended = () => { a.ontimeupdate = null; this.cur = null; while (idx + 1 < starts.length) { idx++; onIndex(idx); } res(t); };
      a.onerror = () => { if (this.fill) return; this.cur = null; rej(new Error('Falha ao tocar áudio')); };
      this.fill = false;
      onIndex(0);
      this._src(URL.createObjectURL(new Blob([NeuralEngine.join(bufs)], { type: 'audio/wav' })), false)
        .then(() => this.p._started())
        .catch((e) => { this.cur = null; rej(e.name === 'NotAllowedError' ? new Error('Toque em ouvir para liberar o áudio') : e); });
    });
  }
  pause() { this.audio.pause(); }
  resume() { return this.audio.play(); }
  canResume() { return !!this.cur && this.audio.src && this.audio.paused && !this.audio.ended; }
  stop() { this.fill = false; this.audio.pause(); this.audio.loop = false; if (this.cur) { const r = this.cur.rej; this.cur = null; r(new Cancelled()); } }
  setRate(r) { this.audio.defaultPlaybackRate = r; this.audio.playbackRate = r; }
}

/* ---------------- motor: voz do Claude ---------------- */
class ClaudeEngine {
  constructor(player, tts) { this.p = player; this.t = tts; this.name = 'claude'; this.batchEnd = null; }
  voices() { return CLAUDE_VOICES; }
  rate(r) { return Math.max(0.7, Math.min(1.5, r)); }
}

/* ---------------- player ---------------- */
export class Player {
  constructor({ getPage, pageCount, audio, keepAlive }) {
    this.getPage = getPage; this.pageCount = pageCount;
    this.audio = audio; this.keepAlive = keepAlive;
    this.listeners = {};
    this.pos = { page: 1, para: 0, chunk: 0 };
    this.state = 'idle'; // idle | loading | playing | paused
    this.rate = 1; this.lang = 'pt'; this.voiceKey = null;
    this.engines = {};
    if (SystemEngine.available()) this.engines.system = new SystemEngine(this);
    if (NeuralEngine.available()) this.engines.neural = new NeuralEngine(this);
    this.engineName = this.engines.neural ? 'neural' : 'system';
    this.token = 0; this.sleep = null; this.tick = null; this.lastTick = 0;
    this.silent = silentWavUrl();
    this._media();
  }
  on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
  emit(ev, d) { for (const fn of this.listeners[ev] || []) try { fn(d); } catch (e) { console.error(e); } }

  attachClaude(tts) { if (tts) this.engines.claude = new ClaudeEngine(this, tts); this._claudeHooks(); }
  get engine() { return this.engines[this.engineName] || this.engines.system || this.engines.neural; }
  setEngine(name) { if (!this.engines[name]) return; const was = this.state === 'playing'; this.stop(); this.engineName = name; if (was) this.play(); }
  setVoice(key) { const was = this.state === 'playing'; this.voiceKey = key; if (this.engines.neural) this.engines.neural.clearCache(); if (was) { this.stop(); this.play(); } }
  setRate(r) {
    this.rate = r;
    const e = this.engine;
    if (e.name === 'neural') e.setRate(r);
    if (e.name === 'claude') e.t.setRate?.(e.rate(r)).catch?.(() => {});
    if ('mediaSession' in navigator && navigator.mediaSession.setPositionState) try { navigator.mediaSession.setPositionState(); } catch (e) {}
  }

  /* posição */
  async paras(page) { return (await this.getPage(page)) || []; }
  async textAt(pos) { const p = await this.paras(pos.page); const pa = p[pos.para]; return pa && pa.c[pos.chunk] != null ? pa.c[pos.chunk] : null; }
  async next(pos) {
    const p = await this.paras(pos.page);
    if (p[pos.para] && pos.chunk + 1 < p[pos.para].c.length) return { page: pos.page, para: pos.para, chunk: pos.chunk + 1 };
    if (pos.para + 1 < p.length) return { page: pos.page, para: pos.para + 1, chunk: 0 };
    for (let pg = pos.page + 1; pg <= this.pageCount(); pg++) { const q = await this.paras(pg); if (q.length) return { page: pg, para: 0, chunk: 0 }; }
    return null;
  }
  async prev(pos) {
    if (pos.chunk > 0) return { ...pos, chunk: pos.chunk - 1 };
    const p = await this.paras(pos.page);
    if (pos.para > 0) return { page: pos.page, para: pos.para - 1, chunk: p[pos.para - 1].c.length - 1 };
    for (let pg = pos.page - 1; pg >= 1; pg--) { const q = await this.paras(pg); if (q.length) return { page: pg, para: q.length - 1, chunk: q[q.length - 1].c.length - 1 }; }
    return { ...pos };
  }
  async normalize(pos) {
    const p = await this.paras(pos.page);
    if (p[pos.para] && p[pos.para].c[pos.chunk] != null) return pos;
    if (p.length) return { page: pos.page, para: 0, chunk: 0 };
    return (await this.next({ page: pos.page, para: 0, chunk: 0 })) || pos;
  }

  _started() { if (this.state !== 'playing') { this.setState('playing'); this._startTick(); } }
  setState(s, msg) { this.state = s; this.emit('state', { state: s, msg }); this._mediaState(); }

  async play() {
    if (this.state === 'playing' || this.state === 'loading') return;
    const e = this.engine;
    if (!e) { this.emit('error', 'Nenhuma voz disponível neste navegador.'); return; }
    if (this.state === 'paused' && e.name === 'neural' && e.canResume()) { this.setState('playing'); this._startTick(); e.resume().catch(() => {}); return; }
    if (this.state === 'paused' && e.name === 'claude' && e.t.active()) { this.setState('playing'); this._startTick(); e.t.resume().catch(() => this._claudeRun(++this.token)); return; }
    const token = ++this.token;
    e.stopped = false;
    this.pos = await this.normalize(this.pos);
    if (e.name !== 'claude' && this.keepAlive && e.name === 'system') { this.keepAlive.src = this.silent; this.keepAlive.volume = 0.01; this.keepAlive.play().catch(() => {}); }
    if (e.name === 'claude') return this._claudeRun(token);
    this._run(token);
  }
  pause() {
    if (this.state !== 'playing' && this.state !== 'loading') return;
    const e = this.engine;
    if (e.name === 'neural' && e.cur) { e.pause(); this.setState('paused'); this._stopTick(); return; }
    if (e.name === 'claude') { e.t.pause().catch(() => {}); this.setState('paused'); this._stopTick(); return; }
    this.token++; e.stop(); this.setState('paused'); this._stopTick();
    if (this.keepAlive) this.keepAlive.pause();
  }
  toggle() { this.state === 'playing' || this.state === 'loading' ? this.pause() : this.play(); }
  stop() {
    this.token++;
    for (const e of Object.values(this.engines)) { try { e.stopped = true; e.name === 'claude' ? (e.t.active() && e.t.stop().catch(() => {})) : e.stop(); } catch (x) {} }
    if (this.keepAlive) this.keepAlive.pause();
    this._stopTick();
    if (this.state !== 'idle') this.setState('idle');
  }
  async jump(pos, autoplay) {
    const was = this.state === 'playing' || this.state === 'loading' || autoplay;
    this.stop();
    this.pos = await this.normalize(pos);
    this.emit('pos', this.pos);
    if (was) this.play();
  }
  async skip(dir) { const np = dir > 0 ? await this.next(this.pos) : await this.prev(this.pos); if (np) this.jump(np); }

  async _run(token) {
    const e = this.engine;
    if (e.name === 'neural') return this._runNeural(token);
    this.setState('loading', e.name === 'neural' && !e.loadedKey ? 'Preparando a voz neural…' : '');
    try {
      while (token === this.token) {
        const text = await this.textAt(this.pos);
        if (text == null) { const n = await this.next(this.pos); if (!n) break; this.pos = n; continue; }
        this.emit('pos', this.pos);
        if (token !== this.token) return;
        await e.say(text);
        if (token !== this.token) return;
        const n = await this.next(this.pos);
        if (!n) break;
        if (this.sleep && this.sleep.type === 'until' && n.page > this.sleep.page) { this.sleep = null; this.emit('sleep', null); this.pause(); this.emit('sample-end'); return; }
        if (this.sleep && this.sleep.type === 'page' && n.page !== this.pos.page) { this.pos = n; this.emit('pos', n); this.sleep = null; this.emit('sleep', null); this.pause(); return; }
        this.pos = n;
      }
      if (token === this.token) { this.stop(); this.emit('end'); }
    } catch (err) {
      if (err && err.cancelled) return;
      if (token !== this.token) return;
      console.error(err);
      this.stop();
      this.emit('error', err.message || String(err));
    }
  }

  /* voz neural: fila de trechos gerados adiantados, tocados em lotes contínuos (bom para tela desligada) */
  async _runNeural(token) {
    const e = this.engines.neural;
    this.setState('loading', e.loadedKey ? '' : 'Preparando a voz neural…');
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (x) {}
    e.filler(); // segura a sessão de áudio desde já (o toque em ouvir libera o player)
    const q = [];
    let tail = null, done = false, filling = false;
    const LOOKAHEAD = 16;
    const refill = async () => {
      if (filling) return; filling = true;
      try {
        while (token === this.token && !done && q.length < LOOKAHEAD) {
          let p = tail ? await this.next(tail) : this.pos;
          if (!p) { done = true; break; }
          tail = p;
          const text = await this.textAt(p);
          if (text && text.trim()) { q.push({ pos: p, text }); e.get(text); }
        }
      } finally { filling = false; }
    };
    try {
      await e.ensure();
      if (token !== this.token) return;
      await refill();
      while (token === this.token) {
        if (!q.length) { if (done) break; await refill(); if (!q.length) break; }
        const head = q[0];
        if (!e.isReady(head.text)) {
          e.filler();
          if (this.state === 'playing') this.emit('status', 'Gerando a voz…');
          await e.get(head.text);
          if (token !== this.token) return;
        }
        // lote: tudo que já está pronto, até ~45 s (e respeitando o fim de página/amostra do timer)
        const batch = [head]; let dur = NeuralEngine.secs(e.ready.get(head.text));
        for (let i = 1; i < q.length && dur < 45 && e.isReady(q[i].text); i++) {
          if (this.sleep && (this.sleep.type === 'page' || this.sleep.type === 'until') && q[i].pos.page !== head.pos.page) break;
          batch.push(q[i]); dur += NeuralEngine.secs(e.ready.get(q[i].text));
        }
        await e.playBatch(batch, (i) => { this.pos = batch[i].pos; this.emit('pos', this.pos); refill(); });
        if (token !== this.token) return;
        q.splice(0, batch.length);
        for (const b of batch) if (!q.some((x) => x.text === b.text)) e.forget(b.text);
        refill();
        const last = batch[batch.length - 1].pos;
        const n = q[0] ? q[0].pos : await this.next(last);
        if (!n) { if (!q.length && done) break; continue; }
        if (this.sleep && this.sleep.type === 'until' && n.page > this.sleep.page) { this.sleep = null; this.emit('sleep', null); this.pause(); this.emit('sample-end'); return; }
        if (this.sleep && this.sleep.type === 'page' && n.page !== last.page) { this.pos = n; this.emit('pos', n); this.sleep = null; this.emit('sleep', null); this.pause(); return; }
      }
      if (token === this.token) { this.stop(); this.emit('end'); }
    } catch (err) {
      if (err && err.cancelled) return;
      if (token !== this.token) return;
      console.error(err);
      this.stop();
      this.emit('error', err.message || String(err));
    }
  }

  /* voz do Claude: entrega lotes de trechos como linhas de uma leitura */
  _claudeHooks() {
    const e = this.engines.claude; if (!e || e.hooked) return; e.hooked = true;
    e.t.onLine(({ id }) => {
      if (!id) return; const [page, para, chunk] = id.split('.').map(Number);
      this.pos = { page, para, chunk }; this.emit('pos', this.pos);
      if (e.batchEnd && id === e.refillAt) this._claudeRefill(this.token);
    });
    e.t.onState(({ state, reason }) => {
      if (this.engineName !== 'claude') return;
      if (state === 'speaking' && this.state !== 'playing') { this.setState('playing'); this._startTick(); }
      if (state === 'idle' && (this.state === 'playing' || this.state === 'loading')) {
        this._stopTick();
        if (reason === 'hidden') this.emit('claude-hidden');
        if (reason === 'completed' && !e.more) { this.setState('idle'); this.emit('end'); }
        else if (reason !== 'replaced' && reason !== 'completed') {
          this.setState('idle', { viewer_stopped: 'Leitura interrompida.', hidden: 'A voz do Claude parou porque a tela apagou ou a página ficou oculta.', rate_limited: 'Limite de voz atingido; tente em instantes.', not_granted: 'Leitura em voz alta desativada para este app.', time_limit: 'Pausa longa demais; toque em ouvir para continuar.' }[reason] || '');
        }
      }
    });
  }
  async _claudeBatch(from, n = 24) {
    const lines = []; let q = from;
    while (q && lines.length < n) {
      const t = await this.textAt(q);
      if (t && t.trim()) lines.push({ text: t.trim(), id: `${q.page}.${q.para}.${q.chunk}` });
      q = await this.next(q);
    }
    return { lines, after: q };
  }
  async _claudeRun(token) {
    const e = this.engines.claude;
    this.setState('loading');
    e.t.setRate?.(e.rate(this.rate)).catch?.(() => {});
    const { lines, after } = await this._claudeBatch(this.pos);
    if (token !== this.token) return;
    if (!lines.length) { this.setState('idle'); return; }
    e.batchEnd = after; e.more = !!after; e.refillAt = lines[Math.max(0, lines.length - 6)].id;
    const opts = { voice: CLAUDE_VOICES.some((v) => v.key === this.voiceKey) ? this.voiceKey : 'buttery', rate: e.rate(this.rate), language: this.lang === 'en' ? 'en' : this.lang === 'es' ? 'es' : 'pt-BR' };
    e.opts = opts;
    e.t.speak(lines, opts).catch((err) => {
      if (token !== this.token) return;
      if (err && err.code === 'stopped') return;
      this._stopTick(); this.setState('idle');
      this.emit('error', { no_gesture: 'Toque em ouvir novamente.', not_granted: 'Leitura em voz alta desativada para este app.', rate_limited: 'Limite de voz atingido; tente em instantes.', busy: 'O microfone está em uso.' }[err && err.code] || 'A voz do Claude falhou.');
    });
  }
  async _claudeRefill(token) {
    const e = this.engines.claude;
    if (!e.batchEnd) return;
    const from = e.batchEnd; e.batchEnd = null;
    const { lines, after } = await this._claudeBatch(from);
    if (token !== this.token || !lines.length) { e.more = false; return; }
    e.batchEnd = after; e.more = !!after; e.refillAt = lines[Math.max(0, lines.length - 6)].id;
    e.t.add(lines, e.opts).catch(() => {});
  }

  /* tempo ouvido + timer de dormir */
  _startTick() {
    this._stopTick();
    this.lastTick = Date.now();
    this.tick = setInterval(() => this._onTick(), 1000);
  }
  _onTick() {
    const now = Date.now();
    const dt = Math.min(70, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if (this.state === 'playing' && dt > 0) this.emit('listen', dt);
    if (this.sleep && this.sleep.type === 'min') {
      const left = this.sleep.endAt - now;
      if (left <= 0) { this.sleep = null; this.emit('sleep', null); this.pause(); }
      else this.emit('sleep', { left });
    }
  }
  _stopTick() { if (this.tick) { this._onTick(); clearInterval(this.tick); this.tick = null; } }
  setSleep(s) { this.sleep = s; this.emit('sleep', s && s.type === 'min' ? { left: s.endAt - Date.now() } : s); }

  /* controles de mídia do sistema (tela bloqueada, fone, relógio) */
  setMeta({ title, author, cover, page }) {
    this.meta = { title, author, cover, page };
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title, artist: author || 'Folha', album: page ? 'Página ' + page : '', artwork: cover ? [{ src: cover, sizes: '300x450', type: 'image/jpeg' }] : [] });
    } catch (e) {}
  }
  _media() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const h = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) {} };
    h('play', () => this.play());
    h('pause', () => this.pause());
    h('stop', () => this.stop());
    h('previoustrack', () => this.skip(-1));
    h('nexttrack', () => this.skip(1));
    h('seekbackward', () => this.skip(-1));
    h('seekforward', () => this.skip(1));
  }
  _mediaState() {
    if (!('mediaSession' in navigator)) return;
    try { navigator.mediaSession.playbackState = this.state === 'playing' || this.state === 'loading' ? 'playing' : this.state === 'paused' ? 'paused' : 'none'; } catch (e) {}
  }
}
