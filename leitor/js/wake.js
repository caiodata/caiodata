/* Manter a tela ligada durante a leitura.
   1) API nativa (Screen Wake Lock), quando o navegador/permite;
   2) se for recusada (ex.: dentro de um iframe sem permissão), um vídeo mínimo e silencioso em loop,
      a mesma técnica da NoSleep.js, que faz o sistema não apagar a tela.
   Solta a tela depois de um tempo sem tocar nela, para não gastar bateria se o celular ficar largado. */
import { WEBM, MP4 } from './nosleep-media.js';

const IDLE_MS = 10 * 60 * 1000;
let wanted = false, lock = null, video = null, mode = 'off', lastTouch = Date.now(), idleT = 0, listeners = [];

function emit() { for (const f of listeners) try { f(mode); } catch (e) {} }
function makeVideo() {
  if (video) return video;
  video = document.createElement('video');
  video.setAttribute('playsinline', ''); video.setAttribute('title', 'Manter a tela ligada'); video.setAttribute('aria-hidden', 'true');
  video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0.01;left:0;bottom:0;pointer-events:none;z-index:-1';
  for (const [type, src] of [['webm', WEBM], ['mp4', MP4]]) { const s = document.createElement('source'); s.src = src; s.type = 'video/' + type; video.appendChild(s); }
  video.addEventListener('loadedmetadata', () => {
    if (video.duration <= 1) video.loop = true;
    else video.addEventListener('timeupdate', () => { if (video.currentTime > 0.5) video.currentTime = Math.random(); });
  });
  document.body.appendChild(video);
  return video;
}

async function acquire() {
  if (!wanted || document.hidden) return;
  if (lock && !lock.released) { mode = 'native'; emit(); return; }
  if ('wakeLock' in navigator) {
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; if (mode === 'native') { mode = 'off'; emit(); } });
      if (video && !video.paused) video.pause();
      mode = 'native'; emit(); return;
    } catch (e) { lock = null; /* recusada: tenta o vídeo */ }
  }
  try {
    const v = makeVideo();
    if (v.paused) await v.play();
    mode = 'video'; emit();
  } catch (e) { mode = 'blocked'; emit(); } // precisa de um toque na tela; tenta de novo no próximo toque
}
function release() {
  if (lock) { lock.release().catch(() => {}); lock = null; }
  if (video && !video.paused) video.pause();
  if (mode !== 'off') { mode = 'off'; emit(); }
}
function armIdle() {
  clearTimeout(idleT);
  if (!wanted) return;
  idleT = setTimeout(() => { if (Date.now() - lastTouch >= IDLE_MS) release(); }, IDLE_MS + 500);
}

export const wake = {
  get mode() { return mode; },
  onChange(f) { listeners.push(f); },
  /** Liga/desliga o pedido (ex.: ao entrar e sair do leitor). Chame de um toque quando possível. */
  set(on) {
    wanted = !!on;
    if (wanted) { lastTouch = Date.now(); armIdle(); acquire(); } else { clearTimeout(idleT); release(); }
  },
};

// cada toque/tecla conta como atividade: renova o tempo e, se a tela tinha sido liberada, pede de novo (o toque é um gesto válido)
for (const ev of ['pointerdown', 'keydown']) {
  window.addEventListener(ev, () => {
    lastTouch = Date.now();
    if (!wanted) return;
    armIdle();
    if (mode === 'off' || mode === 'blocked') acquire();
  }, { passive: true, capture: true });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (video && !video.paused) video.pause(); return; } // com a tela apagada/aba oculta não segura nada (e não atrapalha o áudio)
  if (wanted && Date.now() - lastTouch < IDLE_MS) { mode = 'off'; acquire(); }
});
