#!/usr/bin/env bash
# Baixa os arquivos da voz neural embutida (pasta leitor/voice/, ~88 MB), usados quando o app roda dentro do Claude.
# Eles ficam fora do git por causa do tamanho; rode este script antes de publicar o artefato.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p voice/ort && cd voice
HF=https://huggingface.co/diffusionstudio/piper-voices/resolve/main
for v in "faber pt/pt_BR/faber/medium/pt_BR-faber-medium" "lessac en/en_US/lessac/medium/en_US-lessac-medium"; do
  set -- $v
  curl -fsSL -o "$1.onnx.json" "$HF/$2.onnx.json"
  curl -fsSL -o "$1.onnx" "$HF/$2.onnx"
  split -b 22000000 -d -a 1 "$1.onnx" "$1.onnx.part" && rm "$1.onnx"
done
tmp=$(mktemp -d)
(cd "$tmp" && npm pack onnxruntime-web@1.18.0 @diffusionstudio/piper-wasm@1.0.0 >/dev/null && for f in *.tgz; do tar xzf "$f" && mv package "${f%.tgz}"; done)
cp "$tmp"/onnxruntime-web-1.18.0/dist/ort.wasm.min.js "$tmp"/onnxruntime-web-1.18.0/dist/ort-wasm-simd.wasm ort/
cp "$tmp"/diffusionstudio-piper-wasm-1.0.0/build/piper_phonemize.{js,wasm,data} .
rm -rf "$tmp"
# o modelo e os dados de pronúncia sobem como assets do artefato (upload_asset), em zips sem compressão;
# depois atualize os ids /_blob/ em js/player.js (EMBEDDED e ESPEAK_ZIP)
mkdir -p ../voice-assets
python3 - <<'PY'
import zipfile
for name in ('faber', 'lessac'):
    for i in range(3):
        with zipfile.ZipFile(f'../voice-assets/{name}-{i}.zip','w',zipfile.ZIP_STORED) as z: z.write(f'{name}.onnx.part{i}', f'{name}.onnx.part{i}')
with zipfile.ZipFile('../voice-assets/espeak.zip','w',zipfile.ZIP_STORED) as z: z.write('piper_phonemize.data','piper_phonemize.data')
PY
ls -la . ../voice-assets
