/* Marcadores por voz durante o audiolivro: "salvar esse trecho", "marcar", "nota: …". */
let dict = null, dictReady = null;
export function initVoice() {
  if (dictReady) return dictReady;
  dictReady = (async () => { if (window.__inArtifact) { try { dict = await window.claude.use('dictation'); } catch (e) { dict = null; } } return dict; })();
  return dictReady;
}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceAvailable = () => !!dict || (!window.__inArtifact && !!SR);

/** Interpreta a fala: devolve {kind:'bookmark'|'note', note}. */
export function parse(text) {
  const t = text.trim();
  const m = t.match(/^(?:anota(?:r|ção)?|nota|note)\s*[:,-]?\s*(.*)$/i);
  if (m) return { kind: 'note', note: m[1] };
  if (/\b(salva|salvar|marca|marcar|guarda|guardar|bookmark|save)\b/i.test(t)) {
    const rest = t.replace(/^.*?\b(trecho|isso|aqui|esse|este|parte)\b[.!,]?\s*/i, '').trim();
    return { kind: 'bookmark', note: rest !== t ? rest : '' };
  }
  return { kind: 'note', note: t };
}

/** Ouve uma frase. Precisa ser chamado direto do clique. Resolve com o texto falado ('' se nada). */
export function listenOnce(lang, onPartial) {
  if (dict) {
    return new Promise((res, rej) => {
      let text = '', done = false;
      const offs = [];
      const finish = (v) => { if (done) return; done = true; offs.forEach((f) => f()); res(v); };
      offs.push(dict.onPartial(({ text: t }) => onPartial && onPartial(text + t)));
      offs.push(dict.onFinal(({ text: t }) => { text += t; onPartial && onPartial(text); clearTimeout(stopT); stopT = setTimeout(() => dict.stop().catch(() => {}), 1200); }));
      offs.push(dict.onState(({ state }) => { if (state === 'idle') finish(text.trim()); }));
      let stopT = setTimeout(() => dict.stop().catch(() => {}), 9000);
      dict.start({ language: lang }).catch((e) => { if (!done) { done = true; offs.forEach((f) => f()); rej(e); } });
    });
  }
  if (!SR) return Promise.reject(new Error('Reconhecimento de voz indisponível neste navegador'));
  return new Promise((res, rej) => {
    const r = new SR(); r.lang = lang; r.interimResults = true; r.maxAlternatives = 1;
    let final = '';
    r.onresult = (e) => { let interim = ''; for (const x of e.results) { if (x.isFinal) final = x[0].transcript; else interim += x[0].transcript; } onPartial && onPartial(final || interim); };
    r.onerror = (e) => { if (e.error === 'no-speech') res(''); else rej(new Error(e.error === 'not-allowed' ? 'Permita o microfone para usar comandos de voz' : 'Falha no reconhecimento de voz')); };
    r.onend = () => res(final.trim());
    r.start();
  });
}
