# Test voices

The tests play computer-made voices into the program, so they need no recording of a real person.
The sound files are not in the repository; make them once (Python 3, `pip install sherpa-onnx numpy scipy soundfile`):

1. Put three text-to-speech models from the [sherpa-onnx releases](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models)
   into `tests/audio/models/`: `vits-vctk` (English, 109 voices), `vits-mimic3-bn-multi_low` as `tts-mimic` and
   `vits-coqui-bn-custom_female` as `tts-coqui` (both Bangla).
2. In this folder run `./make.sh`.

| File | What it is |
|---|---|
| `talk16.wav/.json`, `talk16_48k.wav` | 16 voices around a table, with room echo and noise |
| `tableA/B/C.wav`, `table.json` | the same kind of meeting as three phones on the table hear it |
| `bnconv.wav`, `bnconv16.wav`, `bnconv.json` | a Bangla conversation of 6 voices, with the exact text |
| `meet_*.wav`, `meeting.json` | an online meeting: the computer's sound, the microphone with and without loudspeaker echo |
