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

Funciona com qualquer PDF que tenha texto selecionável; PDFs digitalizados (só imagem) abrem no modo Original, mas não podem ser lidos em voz alta.

## Rodar localmente
```
cd leitor && python3 -m http.server 8000
```
Abra http://localhost:8000. Para publicar no GitHub Pages, ative *Settings → Pages → Source: GitHub Actions*; o workflow `.github/workflows/leitor-pages.yml` publica a pasta `leitor/` a cada push na `main`.
