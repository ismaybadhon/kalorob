# Engine files

These files are too big for the repository. They tell voices apart and write Bangla without internet.
Kalorob also runs without them, but then it has no speaker recognition and no offline text.

**The quick way:** take them from the [latest release](https://github.com/ismaybadhon/kalorob/releases/latest).
Copy everything in the `engine` folder of `Kalorob-Windows.zip` into this folder.

**From the original projects:** `scripts/make_engine.sh` downloads them and makes the Bangla model smaller
(Linux or macOS, Python 3 with `pip install onnx onnxruntime`).

| File | From | Licence |
|---|---|---|
| `sherpa-onnx-c-api.dll` | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 1.13.6, Windows x64, shared, MT | Apache 2.0 (contains espeak-ng, GPL 3.0 or later) |
| `onnxruntime*.dll` | [ONNX Runtime](https://github.com/microsoft/onnxruntime), from the same package | MIT |
| `wespeaker_en_voxceleb_resnet34_LM.onnx` | [WeSpeaker](https://github.com/wenet-e2e/wespeaker), converted by sherpa-onnx | CC BY 4.0 |
| `bangla/*` | [vosk-model-small-streaming-bn](https://huggingface.co/alphacep/vosk-model-small-streaming-bn) by Alpha Cephei, converted by sherpa-onnx, encoder quantized to 8 bits | Apache 2.0 |

The full licence texts are in [LICENSES.txt](LICENSES.txt).

For the tests on Linux put `libsherpa-onnx-c-api.so` and `libonnxruntime.so` of the same sherpa-onnx version here too.
