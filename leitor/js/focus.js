/* Modo foco: tela cheia, interface mínima, tela sempre acesa e pomodoro de leitura. */
import { store } from './store.js';
import { $, toast } from './ui.js';

let lock = null, timer = null;
const P = { phase: 'focus', left: 25 * 60, running: false, count: 0, focusMin: 25, breakMin: 5 };

function chime() {
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)();
    [660, 880, 990].forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0, c.currentTime + i * 0.18); g.gain.linearRampToValueAtTime(0.15, c.currentTime + i * 0.18 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + i * 0.18 + 0.9); o.connect(g); g.connect(c.destination); o.start(c.currentTime + i * 0.18); o.stop(c.currentTime + i * 0.18 + 1); });
    setTimeout(() => c.close(), 2000);
  } catch (e) {}
}
function draw() {
  const m = Math.floor(P.left / 60), s = P.left % 60;
  $('#pomoTime').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  $('#pomoPhase').textContent = P.phase === 'focus' ? `Foco · ${P.count} ${P.count === 1 ? 'pomodoro' : 'pomodoros'}` : 'Pausa';
  $('#pomoGo').textContent = P.running ? 'Pausar' : (P.left === (P.phase === 'focus' ? P.focusMin : P.breakMin) * 60 ? 'Começar' : 'Continuar');
  $('#focusBar').classList.toggle('brk', P.phase !== 'focus');
}
let last = 0;
function tick() {
  const now = Date.now(); const dt = Math.round((now - last) / 1000); if (dt < 1) return; last += dt * 1000;
  P.left = Math.max(0, P.left - dt);
  if (P.left === 0) {
    chime();
    if (P.phase === 'focus') { P.count++; store.addPomodoro(); P.phase = 'break'; P.left = (P.count % 4 === 0 ? 15 : P.breakMin) * 60; toast(P.count % 4 === 0 ? 'Pomodoro concluído! Pausa longa de 15 minutos.' : 'Pomodoro concluído! Hora de uma pausa de 5 minutos.', 5000); }
    else { P.phase = 'focus'; P.left = P.focusMin * 60; toast('Pausa terminada. De volta ao livro.', 4000); }
  }
  draw();
}
async function wake(on) {
  try {
    if (on && 'wakeLock' in navigator) { lock = await navigator.wakeLock.request('screen'); }
    else if (!on && lock) { await lock.release(); lock = null; }
  } catch (e) {}
}

export const focus = {
  get on() { return document.body.classList.contains('focus'); },
  async enter() {
    document.body.classList.add('focus');
    $('#focusBar').hidden = false;
    P.phase = 'focus'; P.left = P.focusMin * 60; P.running = false; draw();
    try { if (document.documentElement.requestFullscreen && !window.__inArtifact) await document.documentElement.requestFullscreen(); } catch (e) {}
    wake(true);
    toast('Dica: ligue o “Não perturbe” do aparelho para silenciar notificações.', 5000);
  },
  exit() {
    document.body.classList.remove('focus');
    $('#focusBar').hidden = true;
    clearInterval(timer); timer = null; P.running = false;
    wake(false);
    try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
  },
  toggleTimer() {
    P.running = !P.running;
    if (P.running) { last = Date.now(); timer = setInterval(tick, 500); } else { clearInterval(timer); timer = null; }
    draw();
  },
  reset() { P.running = false; clearInterval(timer); timer = null; P.phase = 'focus'; P.left = P.focusMin * 60; draw(); },
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && focus.on) wake(true); });
