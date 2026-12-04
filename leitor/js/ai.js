/* IA do Claude (capability `sample`): dicionário, tradução, resumos, perguntas sem spoiler,
   estudo guiado, quiz, mapa mental, gênero e recomendações.
   Só funciona quando o app roda pelo Claude; fora dele os recursos mostram como usar. */

let sample = null, ready = null, denied = false;
export function initAI() {
  if (ready) return ready;
  ready = (async () => {
    if (!window.claude || typeof window.claude.use !== 'function') return null;
    try { sample = await window.claude.use('sample'); } catch (e) { sample = null; }
    return sample;
  })();
  return ready;
}
export const aiAvailable = () => !!sample && !denied;

const LANG = { pt: 'português do Brasil', en: 'inglês', es: 'espanhol' };
export const ERR = {
  not_granted: 'Você não permitiu que o app use o Claude. Dá para liberar no menu de permissões do artefato.',
  sampling_disabled: 'O Claude não está disponível nesta conta.',
  rate_limited: 'Muitas perguntas seguidas — espere um pouco e tente de novo.',
  refused: 'O Claude não respondeu a esse pedido.',
  prompt_too_large: 'Texto grande demais; tente um trecho menor.',
  invalid_json: 'A resposta veio num formato inesperado. Tente de novo.',
  session_expired: 'Sua sessão expirou: entre de novo no Claude.',
  cancelled: '',
};
export function errText(e) {
  if (e && (e.code === 'not_granted' || e.code === 'sampling_disabled' || e.code === 'not_declared' || e.code === 'capability_disabled')) denied = true;
  if (e && e.code in ERR) return ERR[e.code];
  return e && e.message && !e.code ? e.message : 'A IA não conseguiu responder agora. Tente de novo.';
}
export const NO_AI = 'Os recursos de IA funcionam quando o app é aberto pelo Claude (no navegador ou no app). Fora dele, o resto do app continua funcionando normalmente.';

function need() { if (!sample || denied) { const e = new Error(NO_AI); e.code = 'no_ai'; throw e; } }
const clip = (t, n) => (t.length > n ? t.slice(0, n) + ' […]' : t);

/** Dicionário + tradução de uma palavra no contexto da frase. */
export async function lookup(word, sentence, lang, target) {
  need();
  return sample.json(
    `Você é um dicionário bilíngue conciso. Palavra: "${word}". Frase em que aparece: "${clip(sentence, 600)}".\n` +
    `Idioma do livro: ${LANG[lang] || lang}. Responda em português do Brasil.\n` +
    `Responda SOMENTE com JSON: {"word": forma no texto, "lemma": forma de dicionário, "pos": classe gramatical, ` +
    `"definition": definição curta no sentido usado na frase, "other": outro sentido comum ou "", "example": frase de exemplo curta, ` +
    `"translation": tradução da palavra para ${LANG[target] || target}, "sentence_translation": tradução da frase inteira para ${LANG[target] || target}}`,
    { modelTier: 'quick', cache: { gcTime: 86400000 } });
}

/** Tradução de um trecho. */
export async function translate(text, target, onText) {
  need();
  const { text: out } = await sample(`Traduza para ${LANG[target] || target}, mantendo o tom literário. Responda só com a tradução.\n\n${clip(text, 4000)}`, { modelTier: 'quick', onText, cache: { gcTime: 86400000 } });
  return out;
}

/** Resumo de um capítulo (só com o texto do capítulo). */
export async function summarize(book, chapterTitle, text, onText, signal) {
  need();
  const { text: out } = await sample(
    `Resuma o capítulo abaixo do livro "${book.title}"${book.author ? ' de ' + book.author : ''}, em português do Brasil.\n` +
    `Formato: uma frase de abertura com a ideia central; depois 4 a 7 tópicos com "- " cobrindo os acontecimentos ou argumentos principais na ordem; ` +
    `termine com "Para lembrar:" e uma frase. Use apenas o texto dado, sem informações de fora nem do resto do livro.\n\n` +
    `Capítulo: ${chapterTitle}\n\n${clip(text, 90000)}`,
    { onText, signal, cache: { gcTime: 86400000 } });
  return out;
}

/** Conversa sobre o livro, sem spoilers. `context` já vem montado só com o que foi lido
 *  (econômico: resumos + trechos relevantes + capítulo atual; completo: todo o texto lido). */
export async function ask(book, context, pageNow, turns, onText, signal, economic) {
  need();
  const rules =
    `Você é um companheiro de leitura do livro "${book.title}"${book.author ? ' de ' + book.author : ''}. ` +
    `O leitor está na página ${pageNow} de ${book.pages}. ` +
    (economic
      ? `Abaixo está o que ele já leu, em três partes: RESUMOS dos trechos anteriores (com páginas), TRECHOS literais que parecem relevantes para a conversa e o TEXTO do capítulo atual até a página ${pageNow}. Prefira o texto literal quando houver; use os resumos para o contexto geral. `
      : `Abaixo está TODO o texto que ele já leu (até a página ${pageNow}). `) +
    `REGRAS: responda só com base nesse material; NUNCA revele, sugira ou especule sobre o que acontece depois da página ${pageNow}, ` +
    `mesmo que você conheça o livro — se a pergunta pedir isso, diga com gentileza que é spoiler e ofereça algo útil sobre o que já foi lido. ` +
    `Se o material não tiver a resposta, diga isso com honestidade. Cite a página quando ajudar ("p. 12"). Responda em português do Brasil, de forma breve (até 150 palavras) salvo pedido em contrário.\n\n` +
    `=== MATERIAL LIDO ===\n${context}\n=== FIM ===`;
  const { text } = await sample([{ role: 'user', content: rules }, ...turns], { onText, signal, cache: false });
  return text;
}

/** Resumo-memória de um trecho já lido (modelo rápido, guardado para sempre no aparelho). */
export async function memory(book, label, text, signal) {
  need();
  const { text: out } = await sample(
    `Faça um resumo-memória, em português do Brasil, do trecho "${label}" do livro "${book.title}", para ser usado depois como contexto ao responder perguntas de um leitor. ` +
    `Em até 140 palavras: quem aparece (nome + quem é + relação com outros), o que acontece em ordem, lugares e termos importantes, e mudanças relevantes. ` +
    `Use só o texto dado, sem antecipar nada. Escreva em frases curtas, sem introdução.\n\n${clip(text, 45000)}`,
    { modelTier: 'quick', signal, cache: { gcTime: 86400000 } });
  return out.trim();
}

/** Leitura guiada: objetivos, conceitos e perguntas-guia para o capítulo. */
export async function guide(book, chapterTitle, text, onText, signal) {
  need();
  const { text: out } = await sample(
    `Crie um roteiro de leitura guiada, em português do Brasil, para o capítulo "${chapterTitle}" do livro "${book.title}". Use só o texto dado.\n` +
    `Seções (títulos em linha própria terminando com ":"):\nAntes de ler: 2 a 3 objetivos.\nConceitos e personagens-chave: até 6 itens "- termo: explicação curta".\n` +
    `Durante a leitura: 3 a 5 perguntas para ter em mente, indicando a página aproximada.\nDepois de ler: 2 perguntas de reflexão.\n\n${clip(text, 90000)}`,
    { onText, signal, cache: { gcTime: 86400000 } });
  return out;
}

/** Perguntas de fixação (múltipla escolha). */
export async function quiz(book, chapterTitle, text, signal) {
  need();
  return sample.json(
    `Crie 6 perguntas de fixação de múltipla escolha, em português do Brasil, sobre o capítulo "${chapterTitle}" do livro "${book.title}", usando só o texto dado. ` +
    `Misture memória, compreensão e interpretação. Responda SOMENTE com um JSON array: ` +
    `[{"q": pergunta, "options": [4 alternativas curtas], "answer": índice 0-3 da correta, "why": explicação de 1 frase com a página}].\n\n${clip(text, 90000)}`,
    { signal, cache: false });
}

/** Mapa mental do texto lido. */
export async function mindmap(book, scopeTitle, text, signal) {
  need();
  return sample.json(
    `Monte um mapa mental de "${scopeTitle}" do livro "${book.title}", usando só o texto dado, em português do Brasil. ` +
    `Responda SOMENTE com JSON: {"center": rótulo curto do tema central, "branches": [{"label": até 4 palavras, "children": [até 4 rótulos de até 6 palavras]}]} ` +
    `com 4 a 6 ramos.\n\n${clip(text, 90000)}`,
    { signal, cache: { gcTime: 86400000 } });
}

/** Gênero de um livro a partir do título e de um trecho. */
export async function classify(title, author, excerpt) {
  need();
  return sample.json(
    `Classifique o livro pelo título e trecho. Responda SOMENTE com JSON {"genre": um de ` +
    `["Romance","Fantasia","Ficção científica","Suspense","Terror","Clássico","Poesia","Biografia","História","Negócios","Autoajuda","Ciência","Filosofia","Técnico","Infantil","Outro"]}.\n` +
    `Título: ${title}\nAutor: ${author || '?'}\nTrecho: ${clip(excerpt, 1500)}`,
    { modelTier: 'quick', cache: { gcTime: 86400000 } });
}

/** Recomendações a partir do histórico e das avaliações. */
export async function recommend(history, signal) {
  need();
  return sample.json(
    `Sou um leitor brasileiro. Meu histórico (título, autor, gênero, nota 1-5 se houver, status):\n${history}\n\n` +
    `Recomende 8 livros reais que eu ainda não tenho, variando entre autores. Prefira livros com edição em português. ` +
    `Marque "public_domain": true só se a obra for de domínio público (então há edição gratuita legal). ` +
    `Responda SOMENTE com JSON array: [{"title","author","genre","why": 1 frase ligando ao meu histórico,"public_domain": boolean}].`,
    { signal, cache: { gcTime: 3600000 } });
}
