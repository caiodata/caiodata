/* Citações como imagem 1080×1920 para stories. */
import { $, esc, modal, saveFile, toast } from './ui.js';

const STYLES = [
  { key: 'paper', name: 'Papel', bg: ['#f6f1e7', '#ece3d1'], ink: '#2a241c', sub: '#7d6c55', accent: '#36558f' },
  { key: 'night', name: 'Noite', bg: ['#1b1610', '#0e0b07'], ink: '#ecd3a8', sub: '#a88f6c', accent: '#e0a35a' },
  { key: 'ink', name: 'Tinta', bg: ['#1f3358', '#0f1b33'], ink: '#f3f1ea', sub: '#aab7d3', accent: '#f3c969' },
  { key: 'cover', name: 'Capa', bg: null, ink: '#ffffff', sub: '#e8e8e8', accent: '#ffffff' },
];

function loadImg(src) { return new Promise((res) => { if (!src) return res(null); const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }); }

export async function renderQuote({ text, book, page }, styleKey = 'paper') {
  const st = STYLES.find((s) => s.key === styleKey) || STYLES[0];
  const W = 1080, H = 1920, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  try { await document.fonts.load('600 64px Literata'); await document.fonts.load('italic 64px Literata'); } catch (e) {}
  const serif = document.fonts && document.fonts.check('64px Literata') ? 'Literata' : 'Georgia';
  const cover = await loadImg(book.cover);
  if (st.bg) {
    const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, st.bg[0]); gr.addColorStop(1, st.bg[1]);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  } else {
    g.fillStyle = '#222'; g.fillRect(0, 0, W, H);
    if (cover) { g.filter = 'blur(40px) brightness(.45) saturate(1.2)'; g.drawImage(cover, -200, -200, W + 400, H + 400); g.filter = 'none'; }
  }
  // capa pequena no topo
  let y = 220;
  if (cover) {
    const cw = 220, ch = 330, cx = (W - cw) / 2;
    g.save(); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 40; g.shadowOffsetY = 18;
    g.drawImage(cover, cx, y, cw, ch); g.restore();
    y += ch + 110;
  } else y += 160;
  // aspas
  g.fillStyle = st.accent; g.font = `600 220px ${serif}`; g.textAlign = 'center';
  g.fillText('“', W / 2, y + 90);
  y += 150;
  // texto: reduz a fonte até caber
  const q = text.replace(/\s+/g, ' ').trim();
  let size = 68, lines;
  const maxH = H - y - 360;
  for (; size >= 34; size -= 2) {
    g.font = `italic ${size}px ${serif}`;
    lines = wrap(g, q, W - 200);
    if (lines.length * size * 1.42 <= maxH) break;
  }
  if (lines.length * size * 1.42 > maxH) { const max = Math.floor(maxH / (size * 1.42)); lines = lines.slice(0, max); lines[max - 1] = lines[max - 1].replace(/\s*\S*$/, '…'); }
  g.fillStyle = st.ink;
  const blockH = lines.length * size * 1.42;
  let ty = y + (maxH - blockH) / 2 + size;
  for (const l of lines) { g.fillText(l, W / 2, ty); ty += size * 1.42; }
  // rodapé
  g.fillStyle = st.accent; g.fillRect(W / 2 - 40, H - 330, 80, 4);
  g.fillStyle = st.ink; g.font = `600 46px ${serif}`;
  g.fillText(trunc(g, book.title, W - 200), W / 2, H - 250);
  g.fillStyle = st.sub; g.font = '400 36px Inter, system-ui, sans-serif';
  g.fillText([book.author, page ? 'p. ' + page : ''].filter(Boolean).join(' · '), W / 2, H - 195);
  g.font = '600 30px Inter, system-ui, sans-serif'; g.globalAlpha = .7;
  g.fillText('Folha', W / 2, H - 110);
  g.globalAlpha = 1;
  return c;
}
function wrap(g, t, max) {
  const words = t.split(' '), out = []; let cur = '';
  for (const w of words) { const n = cur ? cur + ' ' + w : w; if (g.measureText(n).width > max && cur) { out.push(cur); cur = w; } else cur = n; }
  if (cur) out.push(cur);
  return out;
}
function trunc(g, t, max) { if (g.measureText(t).width <= max) return t; while (t && g.measureText(t + '…').width > max) t = t.slice(0, -1); return t + '…'; }

export async function shareQuote(q) {
  let style = 'paper';
  const draw = async () => {
    const c = await renderQuote(q, style);
    const box = $('#qPrev'); box.innerHTML = ''; c.style.width = '100%'; c.style.height = 'auto'; box.append(c);
  };
  const p = modal({
    title: 'Compartilhar citação',
    html: `<div class="q-styles">${STYLES.map((s) => `<button class="chip glass ${s.key === style ? 'active' : ''}" data-qs="${s.key}">${s.name}</button>`).join('')}</div><div id="qPrev" class="q-prev"></div><p class="hint">Imagem no formato dos stories (1080×1920).</p>`,
    actions: [{ label: 'Fechar', value: null }, { label: navigator.canShare && !window.__inArtifact ? 'Compartilhar' : 'Salvar imagem', value: 'go', primary: true }],
  });
  $('#modalBody').addEventListener('click', (e) => { const b = e.target.closest('[data-qs]'); if (!b) return; style = b.dataset.qs; document.querySelectorAll('[data-qs]').forEach((x) => x.classList.toggle('active', x === b)); draw(); });
  draw();
  if ((await p) !== 'go') return;
  const c = await renderQuote(q, style);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const name = 'citacao-' + q.book.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40) + '.png';
  if (!window.__inArtifact && navigator.canShare) {
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: `“${q.text}” — ${q.book.title}` }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  }
  await saveFile(name, blob, 'image/png');
  if (window.__inArtifact) toast('Imagem salva — abra os stories e escolha-a na galeria.', 5000);
}
