#!/bin/bash
# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Gets the engine files from the original projects and makes the Bangla encoder smaller (8 bits).
# Needs: curl, tar, bzip2, python3 with "pip install onnx==1.24.0 onnxruntime==1.29.0" (with these the result is the same, byte for byte). Add --linux for the Linux libraries (tests).
set -euo pipefail
cd "$(dirname "$0")/../engine"
V=1.13.6; REL=https://github.com/k2-fsa/sherpa-onnx/releases/download
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
get() { curl -fL --retry 3 -o "$TMP/$(basename "$1")" "$REL/$1"; }

get "v$V/sherpa-onnx-v$V-win-x64-shared-MT-Release.tar.bz2"
tar -xjf "$TMP/sherpa-onnx-v$V-win-x64-shared-MT-Release.tar.bz2" -C "$TMP"
for f in sherpa-onnx-c-api.dll onnxruntime.dll onnxruntime_providers_shared.dll; do find "$TMP" -name "$f" -exec cp {} . \; -quit; done
if [ "${1:-}" = "--linux" ]; then
  get "v$V/sherpa-onnx-v$V-linux-x64-shared.tar.bz2"; tar -xjf "$TMP/sherpa-onnx-v$V-linux-x64-shared.tar.bz2" -C "$TMP"
  for f in libsherpa-onnx-c-api.so libonnxruntime.so; do find "$TMP" -name "$f" -exec cp -L {} . \; -quit; done
fi
curl -fL --retry 3 -o ThirdPartyNotices-onnxruntime.txt https://raw.githubusercontent.com/microsoft/onnxruntime/v1.27.1/ThirdPartyNotices.txt

get speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx   # (spelled like this at the source)
cp "$TMP/wespeaker_en_voxceleb_resnet34_LM.onnx" .

M=sherpa-onnx-streaming-zipformer-bn-vosk-2026-02-09
get "asr-models/$M.tar.bz2"; tar -xjf "$TMP/$M.tar.bz2" -C "$TMP"; mkdir -p bangla
cp "$TMP/$M"/{decoder.onnx,joiner.onnx,tokens.txt} bangla/
# One line of the word-piece list has no word piece. The library ends the whole program when it reads it.
python3 -I - "$TMP/$M/unigram_500.vocab" bangla/bpe.vocab <<'PY'
import sys
lines = open(sys.argv[1], encoding='utf-8', newline='').read().split('\n')
open(sys.argv[2], 'w', encoding='utf-8', newline='\n').write('\n'.join(l for l in lines if not l or l.split('\t')[0].strip()))
PY
python3 -I - "$TMP/$M/encoder.onnx" bangla/encoder.int8.onnx <<'PY'
import sys
from onnxruntime.quantization import quantize_dynamic, QuantType
quantize_dynamic(sys.argv[1], sys.argv[2], op_types_to_quantize=['MatMul'], weight_type=QuantType.QInt8)
PY
ls -la . bangla
