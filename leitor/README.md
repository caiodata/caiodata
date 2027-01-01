# Folha — leitor de PDFs e audiolivros

App web (PWA) para ler e ouvir livros em PDF, no celular e no computador.

- **Biblioteca** com capas geradas da 1ª página, nº de páginas, progresso, busca, filtros, favoritos e ordenação.
- **Leitor** em modo *Texto* (texto do PDF refluído: tamanho, fonte, entrelinha, largura e alinhamento ajustáveis) ou *Original* (página renderizada, com zoom).
- **Temas**: Claro, Sépia, Escuro e Noite (tons quentes, pouca luz azul) + controle de brilho.
- **Ouvir o livro** com destaque do trecho lido, velocidade, pular trechos e timer para dormir:
  - *Voz neural no aparelho* (Piper/VITS via onnxruntime-web): gera o áudio localmente e toca num `<audio>` com Media Session — continua com a tela bloqueada e aparece nos controles de mídia. Baixa o modelo (~63 MB) na 1ª vez e guarda em cache.
  - *Voz do Claude* (quando aberto como artefato no Claude, navegador do computador).
  - *Vozes do sistema* (speechSynthesis).
- **Métricas**: minutos ouvidos e lendo, páginas lidas por dia, sequência de dias, por livro, mapa das últimas 18 semanas.
- **Nuvem**: aberto pelo Claude, a biblioteca, os PDFs (até 20 MB cada), progresso, ajustes e métricas sincronizam entre aparelhos. Fora do Claude, tudo fica no IndexedDB do aparelho.

### Mais opções de leitura e de biblioteca
- **No leitor (qualquer formato):** sumário com o capítulo atual, marcadores e citações; busca no livro (sem diferenciar acentos); capítulo e página do capítulo na barra de cima; 8 temas (Claro, Sépia, Escuro, Noite, Contraste, Sépia forte, Crepúsculo, Matrix); 11 fontes; espessura da letra; alinhamento à esquerda, justificado, centro ou direita; hifenização; espaço entre parágrafos e recuo; duas páginas na horizontal (quando a página cabe na tela); margens laterais.
- **Gestos (podem ser desligados em Ajustes):** canto superior esquerdo alterna claro/escuro; canto superior direito salva ou tira um marcador; deslizar na borda esquerda muda o brilho.
- **Menu ⋯:** sobre o documento, meu comentário, compartilhar o arquivo, travar a rotação (Android, em tela cheia), modo infantil (só virar páginas e ouvir; segure o cadeado para sair) e mover para a lixeira.
- **Meu dicionário:** salve palavras ao tocar no texto (estrangeiras, personagens, termos); elas ficam sublinhadas nos livros.
- **Biblioteca:** “Quero ler”, coleções, autores e formatos (em Organizar), anotações de todos os livros, lixeira com restauração (apaga de vez após 30 dias), visão em grade ou lista, ordenar por autor, formato ou tamanho.
- **Ajustes:** abrir o último livro ao iniciar e tela cheia ao abrir um livro.

### Versão 2
- **Anotações:** destaques em 4 cores, notas, citações favoritas e marcadores (botão ou voz: “salvar esse trecho”, “nota: …”). Exportação em PDF ou Markdown.
- **Ao tocar no texto:** ouvir dali, dicionário e tradução da palavra ou do trecho, compartilhar a citação como imagem 1080×1920 para stories.
- **IA do livro (Claude):** resumo por capítulo, perguntas sem spoiler (só com o texto até onde você leu), leitura guiada, quiz de fixação e mapa mental.
- **Hábito:** meta diária (minutos ou páginas), sequência e recorde, ritmo (páginas/hora e previsão de término), gêneros mais lidos, desafios do mês e do ano, 16 conquistas, retrospectiva anual.
- **Descobrir:** recomendações a partir do histórico, gêneros e notas; amostra do 1º capítulo (texto ou áudio) para livros ainda não começados.
- **Modo foco** com pomodoro e tela sempre acesa; **sons ambientes** gerados na hora (chuva, lareira, mar, floresta, café, cosmos, noite), com trilha automática pelo gênero.
- **Sincronização leitura ↔ áudio:** com o áudio parado, o ponto de partida acompanha o trecho visível; ao ouvir, o texto acompanha a voz.

Os recursos de IA e ditado dependem do app aberto pelo Claude. O resto funciona em qualquer navegador.

Aceita **PDF, EPUB, MOBI/AZW/AZW3/PRC (Kindle sem DRM), DOCX, ODT, FB2, RTF, HTML, Markdown e TXT** e quadrinhos **CBR, CBZ, CB7 e CBT** (páginas-imagem no leitor de livros, com zoom e tela cheia; ficam só no aparelho) (e qualquer arquivo de texto puro). Formatos que não são PDF são convertidos ao importar num livro de texto paginado (com capa, título, autor e capítulos) e funcionam com voz, anotações, IA e nuvem. PDFs com texto selecionável funcionam por completo; PDFs digitalizados (só imagem) abrem no modo Original, mas não podem ser lidos em voz alta.

### Quadrinhos
Estante própria (menu **Quadrinhos**), separada dos livros, e leitor de imagens:
- **CBZ** (com leitura do `ComicInfo.xml`: série, número, autores, sinopse e sentido mangá), **CBT**, **CBR** (RAR 4 e 5), **CB7** (7-Zip), ZIP de imagens, PDF como HQ e imagens soltas (viram uma HQ só). CBR e CB7 são abertos com [libarchive.js](https://github.com/nika-begiashvili/libarchivejs) (MIT, em `vendor/libarchive/`) e convertidos uma vez para CBZ, sem recomprimir as imagens.
- Uma página, **duas páginas** (capa sozinha) ou **rolagem vertical** (webtoon); ajuste à tela, à largura ou tamanho original.
- **Sentido mangá** (direita → esquerda) em toques, teclas, arraste e miniaturas.
- Arraste com animação, toques nas bordas, **zoom por pinça / duplo toque / Ctrl + roda**, miniaturas, tela cheia e controles que se escondem.
- Progresso, páginas lidas e tempo entram nas métricas; na nuvem do Claude as páginas vão como imagens para abrir em outro aparelho.

## Rodar localmente
```
cd leitor && python3 -m http.server 8000
```
Abra http://localhost:8000. Para publicar no GitHub Pages, ative *Settings → Pages → Source: GitHub Actions*; o workflow `.github/workflows/leitor-pages.yml` publica a pasta `leitor/` a cada push na `main`.
