# How Kalorob works

For people who want to change the code or check the claims. The program has two parts: a small web server written in Go
(`desktop/*.go`, standard library only) and one HTML page (`desktop/page/`) that Chrome shows as an app window.

```
 phones ── UDP 47151 (find), HTTP 47150 (sound) ──▶  Kalorob.exe   127.0.0.1:47123, a new token at every start
 computer's sound (WASAPI loopback) ─────────────▶   /api/embed        voice print of a line (sherpa-onnx)
                                                     /api/asr/*        offline Bangla (sherpa-onnx)
                                                     /api/system/*     the computer's sound, for online meetings
                                                     /api/session*, /api/phone/*, /api/translate, /api/old/*, /api/update
                                                             │ the page is embedded in the exe
                                                     Chrome app window
 microphone, phones and computer sound ─▶ mixer ─▶ speech engine (Chrome, offline, Gemini, or Claude's box)
                                                ─▶ MP3 on disk
                                                ─▶ last 2 minutes at 16 kHz, from which each finished line's voice is cut
 line ─▶ voice print ─▶ nearest known speaker;   stop ─▶ all lines are grouped again
```

## Files

| Go | What |
|---|---|
| `main.go` | flags, port, token, host check, routes, recordings, translation, internet check, start and end |
| `asr.go` | offline Bangla: streams, sentence ends, positions, special words |
| `speaker.go`, `native_*.go` | voice prints; loading the DLL and calling it without cgo on Windows |
| `system*.go` | the computer's sound: WASAPI loopback of every playback device, joined into one stream |
| `phone.go`, `sockopt_*.go` | finding phones and passing their sound on |
| `library.go`, `oldfiles.go`, `update.go`, `platform_*.go` | library and trash, recordings of earlier versions, new versions, Windows helpers |

| Page (joined in this order by `scripts/page.cjs`) | What |
|---|---|
| `head.html` | style and markup |
| `app1.js` | basics, icons, settings, the recording's data, saving, dialogs |
| `spectral.js` | grouping voices |
| `line.js` | the line on the first screen and above the live sentence |
| `engines.js` | offline engine, special words, Claude's box, switching when the internet drops |
| `app2.js` | Chrome and Gemini engines, punctuation, lines, speakers |
| `audiofile.js`, `fast.js` | reading audio files in pieces, writing down a whole file |
| `app3.js` | recorder, player, waveform |
| `phone.js` | mixer, phones, automatic volume, online meetings, the microphone dialog |
| `app4.js` | translation, text and Word files |
| `app5.js` | bars, menus, library, settings, help, start-up |

The phone app (`android/`) is plain Java: `MainActivity` (screen), `MicService` (recording in the background, a copy on the phone),
`MicServer` (being found, sending sound).

## Decisions worth knowing

**Offline speech.** Vosk's small streaming Bangla model, run by sherpa-onnx with `modified_beam_search`. Every sentence gets a new
stream that starts with the last half second again; resetting the old stream made the model miss the first words (word error
36 % → 25 % on the same talks, measured with an earlier set of voices). Talk without a pause is cut after 16 s at its longest gap. A whisper of noise (−66 dB) is added,
because the model invents words on perfect silence.

**Special words.** sherpa-onnx "hotwords", with the usual Bangla endings added (‑ের, ‑কে, ‑তে …). `ইউনিসেফ = UNICEF` in the list
means "write the left side as the right side" and works with every engine.

**Letter forms.** য়, ড় and ঢ় can be stored as one character or as two. The one-character form is kept everywhere; compare texts only
after bringing them to the same form.

**Speakers.** Each line gives a 256-number voice print (WeSpeaker ResNet34). While recording, a line goes to the nearest known voice above 0.5.
After stopping, all lines are grouped again (average linkage and spectral clustering, the better silhouette wins) and names are
kept by overlap. In an online meeting nobody is on both sides: a voice from the computer and a voice in the room are never the same person.

**Several phones.** Their sound is lined up by comparing loudness curves (up to 1.5 s apart). At the start of a sentence the phone with the
clearest first 80 ms wins; in the middle only one that is 8 dB clearer can take over. Loudness is compared before the automatic volume.

**Online meetings.** The program copies what the computer plays and the page mixes it with the microphone. With loudspeakers the microphone hears
the others again. The page learns how loud that echo is and lets the microphone through only when it is clearly louder.

**Safety.** The server listens on 127.0.0.1 only, checks the Host header, refuses to be framed and needs a token that changes at every start.
That keeps web pages out. It does not protect against other programs or other Windows users on the same computer, which can read the page and its token.
Phones send their sound as plain HTTP over the local network, after a code has been typed in. "Offline" never switches to an online engine, and translation
(Google) stays off with it unless the user agrees once more. Kalorob never asks for or uses a Claude login; Claude's dictation types into a box, and "tidy up with Claude" is
copy and paste.

**Things that must stay** for people who already use it: port 47123, the `kothalipi.*` keys in the browser's storage, the `X-KL-*` headers, `KLMIC?`,
the Android package `app.kothalipi.mic` and its signing key (kept outside this repository). KothaLipi was the first name of the program.

## Measurements

Computer-made voices in a simulated room, measured in the build environment. Real meetings will do worse.

| Test | Result |
|---|---|
| Offline Bangla, long talks | 18–20 % of the words wrong (synthetic voices); the model's makers report 17–33 % on public test sets |
| Speed of the offline engine on 2 server cores | 13–19 times faster than listening |
| 16 voices, laptop microphone | 95 % of the lines with the right speaker while recording, 100 % after stopping |
| 3 phones, 16 voices, one phone gone for 20 s | all 78 lines, 87–90 % while recording, 96–100 % after stopping |
| Online meeting, 1 voice at the laptop and 5 online | 30 of 30 sentences, 28 with the right speaker, also with loudspeaker echo |
| The Windows program under Wine, capturing sound that was really played | the same sound (0.995 envelope match) from two playback devices, no holes |

## Known limits

- No speaker recognition when several people talk at once.
- Offline text is Bangla only and has no commas.
- Sound from phones and online meetings goes to Chrome's speech recognition only from Chrome 135 on; before that the offline engine takes over.
- Claude's dictation hears only the laptop's own microphone, at most 2 minutes at a time.
- A program that plays sound in WASAPI exclusive mode cannot be captured. Meeting programs do not do this.
- The exe is not signed. Windows warns, and with Smart App Control switched on it does not start at all; `Kalorob-Browser.html` still works then, without
  library, offline text, speakers and phones.
