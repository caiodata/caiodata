/* Voz neural no aparelho (Piper VITS via onnxruntime-web).
   Roda num Web Worker: baixa o modelo de voz uma vez, guarda no Cache Storage
   e gera WAV para cada trecho de texto. Nada sai do aparelho além do download. */
// Endereços padrão (app instalado fora do Claude); dentro do Claude o app manda os arquivos embutidos via 'config'.
let ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/';
let PH = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
let HF = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main/';
let LOCAL = null; // {key: {config, parts:[...], zipped}} para vozes embutidas
let ESPEAK_ZIP = null, espeakUrl = null;
/** Extrai o primeiro arquivo de um .zip sem compressão (como os gerados para a voz embutida). */
function unzipStored(buf) {
  const d = new DataView(buf);
  if (d.getUint32(0, true) !== 0x04034b50) return new Uint8Array(buf);
  let eocd = buf.byteLength - 22;
  while (eocd >= 0 && d.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const cd = d.getUint32(eocd + 16, true);
  if (d.getUint16(cd + 10, true) !== 0) throw new Error('zip comprimido não suportado');
  const size = d.getUint32(cd + 20, true), lho = d.getUint32(cd + 42, true);
  const off = lho + 30 + d.getUint16(lho + 26, true) + d.getUint16(lho + 28, true);
  return new Uint8Array(buf, off, size);
}
let libsLoaded = false;
function loadLibs() {
  if (libsLoaded) return;
  importScripts(ORT + 'ort.wasm.min.js', PH + '.js');
  ort.env.wasm.wasmPaths = ORT;
  ort.env.wasm.numThreads = 1;
  libsLoaded = true;
}

let session = null, config = null, voiceKey = null, phon = null, loading = null;
const queue = [];
let busy = false;

function idb() {
  return new Promise((res) => {
    try { const r = indexedDB.open('folha-voice', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch (e) { res(null); }
  });
}
async function idbGet(k) { const d = await idb(); if (!d) return null; return new Promise((res) => { try { const q = d.transaction('f').objectStore('f').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } }); }
async function idbPut(k, v) { const d = await idb(); if (!d) return; return new Promise((res) => { try { const t = d.transaction('f', 'readwrite'); t.objectStore('f').put(v, k); t.oncomplete = res; t.onerror = res; } catch (e) { res(); } }); }

async function fetchCached(url, onProgress) {
  let cache = null;
  try { cache = await caches.open('folha-voices-v1'); } catch (e) {}
  if (cache) {
    try { const hit = await cache.match(url); if (hit) return hit.arrayBuffer(); } catch (e) {}
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error('Falha ao baixar ' + url.split('/').pop() + ' (' + res.status + ')');
  const total = +(res.headers.get('Content-Length') || 0);
  const reader = res.body.getReader();
  const parts = []; let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); loaded += value.length;
    onProgress && onProgress(loaded, total);
  }
  const blob = new Blob(parts);
  if (cache) { try { await cache.put(url, new Response(blob)); } catch (e) {} }
  return blob.arrayBuffer();
}
/** Modelo embutido em partes: junta tudo e guarda no IndexedDB para abrir instantâneo das próximas vezes. */
async function fetchParts(key, urls, onProgress) {
  const hit = await idbGet('model:' + key);
  if (hit) return hit;
  const bufs = []; let done = 0, total = 0;
  for (const u of urls) {
    const raw = await fetchCached(u, (l, t) => onProgress && onProgress(done + l, total || (t ? t * urls.length : 0)));
    const b = unzipStored(raw);
    bufs.push(b); done += b.byteLength; total = Math.max(total, done);
  }
  const all = new Uint8Array(done); let o = 0;
  for (const b of bufs) { all.set(b, o); o += b.length; }
  await idbPut('model:' + key, all.buffer);
  return all.buffer;
}

async function getPhonemizer() {
  if (phon) return phon;
  if (ESPEAK_ZIP && !espeakUrl) {
    let data = await idbGet('espeak');
    if (!data) { const z = unzipStored(await fetchCached(ESPEAK_ZIP)); data = z.slice().buffer; await idbPut('espeak', data); }
    espeakUrl = URL.createObjectURL(new Blob([data]));
  }
  const lines = [];
  const mod = await createPiperPhonemize({
    print: (l) => lines.push(l),
    printErr: () => {},
    noInitialRun: true,
    locateFile: (f) => f.endsWith('.wasm') ? PH + '.wasm' : f.endsWith('.data') ? (espeakUrl || PH + '.data') : f,
  });
  phon = { mod, lines };
  return phon;
}

async function phonemize(text, espeakVoice) {
  // Recria o módulo se uma chamada anterior falhou: o emscripten pode encerrar o runtime.
  for (let attempt = 0; attempt < 2; attempt++) {
    const p = await getPhonemizer();
    p.lines.length = 0;
    try {
      p.mod.callMain(['-l', espeakVoice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
      const ids = [];
      for (const l of p.lines) {
        try { const j = JSON.parse(l); if (j.phoneme_ids) ids.push(...j.phoneme_ids); } catch (e) {}
      }
      if (ids.length) return ids;
    } catch (e) { /* tenta de novo com módulo novo */ }
    phon = null;
  }
  throw new Error('Não foi possível converter o texto em fonemas');
}

function toWav(samples, rate) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(o, s < 0 ? s * 32768 : s * 32767, true); o += 2; }
  return buf;
}

async function load(key, path) {
  if (voiceKey === key && session) return;
  loadLibs();
  session = null; config = null; voiceKey = null;
  let model;
  const progress = (l, t) => postMessage({ type: 'progress', loaded: l, total: t });
  if (LOCAL && LOCAL[key]) {
    config = JSON.parse(new TextDecoder().decode(await fetchCached(LOCAL[key].config)));
    model = await fetchParts(key, LOCAL[key].parts, (l, t) => progress(l, LOCAL[key].size || t));
  } else {
    const base = HF + path;
    config = JSON.parse(new TextDecoder().decode(await fetchCached(base + '.json')));
    model = await fetchCached(base, progress);
  }
  postMessage({ type: 'progress', loaded: 1, total: 1, phase: 'init' });
  session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  await getPhonemizer();
  voiceKey = key;
}

async function synth(text, rate) {
  const ids = await phonemize(text, config.espeak.voice);
  const inf = config.inference || {};
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) / Math.max(0.5, Math.min(2.5, rate || 1)), inf.noise_w ?? 0.8]), [3]),
  };
  if (config.num_speakers > 1) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
  const out = await session.run(feeds);
  return toWav(out.output.data, config.audio.sample_rate);
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    try {
      if (job.type === 'load') {
        await load(job.key, job.path);
        postMessage({ type: 'loaded', id: job.id, key: job.key });
      } else if (job.type === 'synth') {
        if (!session) throw new Error('Voz não carregada');
        const buf = await synth(job.text, job.rate);
        postMessage({ type: 'audio', id: job.id, buf }, [buf]);
      }
    } catch (e) {
      postMessage({ type: 'error', id: job.id, message: String(e && e.message || e) });
    }
  }
  busy = false;
}

onmessage = (e) => {
  const m = e.data;
  if (m.type === 'config') { if (m.ort) ORT = m.ort; if (m.ph) PH = m.ph; if (m.hf) HF = m.hf; LOCAL = m.local || null; ESPEAK_ZIP = m.espeakZip || null; return; }
  if (m.type === 'cancel') {
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].type === 'synth') { postMessage({ type: 'error', id: queue[i].id, message: 'cancelled' }); queue.splice(i, 1); }
    return;
  }
  queue.push(m);
  pump();
};
