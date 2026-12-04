/* Trilhas ambientes geradas na hora com Web Audio (sem arquivos): chuva, lareira, mar, floresta, café, cosmos e noite. */
export const SCENES = [
  { key: 'chuva', name: 'Chuva na janela' },
  { key: 'lareira', name: 'Lareira' },
  { key: 'mar', name: 'Ondas do mar' },
  { key: 'floresta', name: 'Floresta' },
  { key: 'cafe', name: 'Café' },
  { key: 'cosmos', name: 'Cosmos' },
  { key: 'noite', name: 'Noite de verão' },
];
export const GENRE_SCENE = {
  'Romance': 'chuva', 'Fantasia': 'floresta', 'Ficção científica': 'cosmos', 'Suspense': 'noite', 'Terror': 'noite',
  'Clássico': 'lareira', 'Poesia': 'mar', 'Biografia': 'cafe', 'História': 'lareira', 'Negócios': 'cafe', 'Autoajuda': 'mar',
  'Ciência': 'cosmos', 'Filosofia': 'chuva', 'Técnico': 'cafe', 'Infantil': 'floresta', 'Outro': 'chuva',
};

let ctx = null, master = null, cur = null, vol = 0.5, ducked = false;
function ac() {
  if (!ctx) { ctx = new (window.AudioContext || window.webkitAudioContext)(); master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination); }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
function noise(kind = 'white', secs = 6) {
  const n = ctx.sampleRate * secs, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  let last = 0, b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    else if (kind === 'pink') { b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
    else d[i] = w;
  }
  return b;
}
function src(buf, out) { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.connect(out); s.start(); return s; }
function filt(type, f, q = 0.7) { const x = ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; }
function gain(v) { const g = ctx.createGain(); g.gain.value = v; return g; }
function lfo(rate, depth, param) { const o = ctx.createOscillator(), g = gain(depth); o.frequency.value = rate; o.connect(g); g.connect(param); o.start(); return o; }
function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[0]; }

function build(key) {
  const out = gain(1); out.connect(master);
  const stops = [], timers = [];
  const every = (min, max, fn) => { let t; const tick = () => { fn(); t = setTimeout(tick, min + Math.random() * (max - min)); timers.push(t); }; t = setTimeout(tick, min); timers.push(t); };
  const blip = (freq, dur, vol, type = 'sine', to) => {
    const o = ctx.createOscillator(), g = gain(0), now = ctx.currentTime;
    o.type = type; o.frequency.setValueAtTime(freq, now); if (to) o.frequency.exponentialRampToValueAtTime(to, now + dur);
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vol, now + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g); g.connect(out); o.start(now); o.stop(now + dur + 0.05);
  };
  const W = noise('white'), P = noise('pink'), B = noise('brown');
  if (key === 'chuva') {
    const g1 = gain(0.35); stops.push(src(W, chain(filt('highpass', 500), filt('lowpass', 5000), g1)) ); g1.connect(out);
    const g2 = gain(0.25); stops.push(src(B, chain(filt('lowpass', 400), g2))); g2.connect(out);
    every(40, 160, () => blip(1800 + Math.random() * 2600, 0.04, 0.05 * Math.random(), 'triangle', 600));
  }
  if (key === 'lareira') {
    const g1 = gain(0.6); stops.push(src(B, chain(filt('lowpass', 380), g1))); g1.connect(out);
    every(60, 500, () => { const n = 1 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) setTimeout(() => blip(2000 + Math.random() * 3000, 0.015, 0.12 * Math.random(), 'square'), i * 30); });
  }
  if (key === 'mar') {
    const g1 = gain(0.35); stops.push(src(P, chain(filt('lowpass', 900), g1))); g1.connect(out);
    stops.push(lfo(0.09, 0.3, g1.gain));
    const g2 = gain(0.12); stops.push(src(W, chain(filt('highpass', 2500), g2))); g2.connect(out);
    stops.push(lfo(0.09, 0.1, g2.gain));
  }
  if (key === 'floresta') {
    const f = filt('bandpass', 500, 0.6), g1 = gain(0.5); stops.push(src(P, chain(f, g1))); g1.connect(out);
    stops.push(lfo(0.05, 250, f.frequency));
    every(2500, 8000, () => { const base = 2200 + Math.random() * 1800; const n = 2 + Math.floor(Math.random() * 4); for (let i = 0; i < n; i++) setTimeout(() => blip(base, 0.12, 0.05, 'sine', base * (1.2 + Math.random() * 0.4)), i * 160); });
  }
  if (key === 'cafe') {
    const g1 = gain(0.45); stops.push(src(P, chain(filt('bandpass', 700, 0.4), g1))); g1.connect(out);
    stops.push(lfo(0.3, 0.08, g1.gain));
    every(3000, 9000, () => blip(2600 + Math.random() * 1600, 0.5, 0.03, 'sine'));
  }
  if (key === 'cosmos') {
    for (const [f, v] of [[55, 0.12], [82.6, 0.08], [110.4, 0.06], [164.3, 0.03]]) {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; const g = gain(v); const lp = filt('lowpass', 600);
      o.connect(lp); lp.connect(g); g.connect(out); o.start(); stops.push(o, lfo(0.03 + Math.random() * 0.05, 0.4, o.detune));
      stops.push(lfo(0.02, 300, lp.frequency));
    }
    const g2 = gain(0.06); stops.push(src(P, chain(filt('lowpass', 1200), g2))); g2.connect(out);
  }
  if (key === 'noite') {
    const g1 = gain(0.2); stops.push(src(P, chain(filt('lowpass', 600), g1))); g1.connect(out);
    every(600, 1800, () => { const f = 4200 + Math.random() * 600; const n = 3 + Math.floor(Math.random() * 4); for (let i = 0; i < n; i++) setTimeout(() => blip(f, 0.05, 0.025, 'sine'), i * 70); });
  }
  return { stop() { for (const t of timers) clearTimeout(t); timers.length = 0; for (const s of stops) try { s.stop(); } catch (e) {} out.disconnect(); } };
}

function applyVol(fade = 0.6) { if (!ctx) return; const v = cur ? vol * (ducked ? 0.35 : 1) : 0; master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setTargetAtTime(v, ctx.currentTime, fade / 3); }

export const ambient = {
  get scene() { return cur ? cur.key : null; },
  play(key) {
    ac();
    if (cur) { const old = cur; master.gain.setTargetAtTime(0, ctx.currentTime, 0.15); setTimeout(() => old.node.stop(), 500); }
    cur = { key, node: build(key) };
    setTimeout(() => applyVol(1.5), cur ? 520 : 0);
  },
  stop() { if (!cur) return; const old = cur; cur = null; applyVol(0.5); setTimeout(() => old.node.stop(), 700); },
  setVolume(v) { vol = v; applyVol(0.2); },
  duck(on) { ducked = on; applyVol(0.8); },
  get volume() { return vol; },
};
