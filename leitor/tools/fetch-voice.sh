#!/usr/bin/env bash
# Baixa os arquivos da voz neural embutida (pasta leitor/voice/, ~88 MB), usados quando o app roda dentro do Claude.
# Eles ficam fora do git por causa do tamanho; rode este script antes de publicar o artefato.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p voice/ort && cd voice
HF=https://huggingface.co/diffusionstudio/piper-voices/resolve/main/pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx
curl -fsSL -o faber.onnx.json "$HF.json"
curl -fsSL -o faber.onnx "$HF"
split -b 22000000 -d -a 1 faber.onnx faber.onnx.part && rm faber.onnx
tmp=$(mktemp -d)
(cd "$tmp" && npm pack onnxruntime-web@1.18.0 @diffusionstudio/piper-wasm@1.0.0 >/dev/null && for f in *.tgz; do tar xzf "$f" && mv package "${f%.tgz}"; done)
cp "$tmp"/onnxruntime-web-1.18.0/dist/ort.wasm.min.js "$tmp"/onnxruntime-web-1.18.0/dist/ort-wasm-simd.wasm ort/
cp "$tmp"/diffusionstudio-piper-wasm-1.0.0/build/piper_phonemize.{js,wasm,data} .
rm -rf "$tmp"
ls -la
