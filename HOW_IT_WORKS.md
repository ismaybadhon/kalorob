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
| `ws.go` | sound from the program to the page, over a WebSocket |
| `library.go`, `oldfiles.go`, `update.go`, `platform_*.go` | library and trash, recordings of earlier versions, new versions, Windows helpers |

| Page (joined in this order by `scripts/page.cjs`) | What |
|---|---|
| `head.html` | style and markup |
| `app1.js` | basics, icons, settings, the recording's data, saving, dialogs |
| `spectral.js` | grouping voices |
| `line.js` | the line on the first screen and above the live sentence |
| `engines.js` | offline engine, special words, Claude's box, switching when the internet drops |
| `chrome.js` | Chrome's speech service: cutting the sound into pieces, asking again for lost sentences |
| `app2.js` | Gemini engine, punctuation, lines, speakers |
| `audiofile.js`, `fast.js` | reading audio files in pieces, writing down a whole file |
| `app3.js` | recorder, player, waveform |
| `phone.js` | mixer, phones, automatic volume, online meetings, the microphone dialog |
| `app4.js` | translation, text and Word files |
| `app5.js` | bars, menus, library, settings, help, start-up |

The phone app (`android/`) is plain Java: `MainActivity` (screen), `MicService` (recording in the background, a copy on the phone),
`MicServer` (being found, sending sound).

## Decisions worth knowing

**Chrome's speech service.** Measured on a Windows 11 laptop with Chrome 159 (24 December 2026): a session understands about 33 seconds of sound
(1 MB at 16 kHz) and then says nothing any more, without an error or an end. It does accept sound that a page hands over
(`MediaStreamTrackGenerator`), several sessions at a time, and sound that arrives four times faster than it was spoken. So `chrome.js` keeps the last two
minutes and gives every session a piece of at most 29 seconds, cut in a pause; the next one begins exactly there. The service also forgets sentences now and then:
words that were already shown vanish, the finished sentence comes back empty, or there are far too few letters for the time somebody talked. Such a
stretch is sent once or twice more, next to what goes on, and the line is put in its place. After a short loss of the internet the waiting sound is sent
faster until it has caught up, and audio files are sent that way from beginning to end.

**Which stretch of the sound is this line?** Chrome does not say, but the voice comparison and the player need to know. `place()` weighs three clues, none
of them exact: when the finished sentence came, when its first words came, and how long it takes to say so many letters. Then it takes the pauses that fit
best. How late the answers are is learned on the way (about 0.9 s of sound live, 1.4 s when sound is sent faster). With music or a fan in the background,
where a pause is not quiet, the clearest dip near the expected place has to do.

**The clock of the sound.** Chrome lets go of the loudspeakers' clock when a page plays only silence for 30 seconds, and the timer it uses instead skips time
while the computer is busy: 4 to 17 % of the sound was missing on that laptop, in the MP3 as well. A constant signal of 0.0000001 keeps the real clock
(`keepClock` in `app3.js`).

**Sound to the page** goes over a WebSocket. On the same laptop something held back an ordinary endless HTTP answer for 5 to 6 seconds, probably a virus scanner.

**Windows 11 saves power on programs without a window.** Kalorob's window belongs to Chrome, so Windows ran the program itself at a fifth of the speed:
the offline engine wrote only 3 to 7 times faster than listening on a laptop with 12 logical processors. One call at the start (`fullSpeed` in
`platform_windows.go`) ends that: 31 times. A third thread for the offline engine makes it slower again, so it gets two.

**A page in the background** gets very little processor time too. Comparing a voice with four threads stopped it for up to a second, so during a recording
this runs in one thread at background priority. Timers that must keep their time (`every`, `sleep`) run in a worker.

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

Computer-made voices in a simulated room, measured in the build environment, unless it says otherwise. Real meetings will do worse. “Wrong words” is
strict: another spelling and a word written apart count as mistakes.

| Test | Result |
|---|---|
| Offline Bangla, long talks | 18–20 % of the words wrong (synthetic voices); the model's makers report 17–33 % on public test sets |
| Real people: 18 sentences read aloud, 368 words (Bengali test set of [FLEURS](https://huggingface.co/datasets/google/fleurs)), on the laptop | 19 % of the words wrong offline, 20 % with Chrome 159 |
| Speed of the offline engine | 13–19 times faster than listening on 2 server cores, 31 times on the laptop |
| 16 voices, laptop microphone | 95 % of the lines with the right speaker while recording, 99–100 % after stopping |
| One phone as the microphone, 16 voices, Wi-Fi lost for a moment | all 80 lines, 95 % while recording, 99 % after stopping, no sound lost |
| 3 phones, 16 voices, one phone gone for 20 s | all 78 lines, 94 % while recording, 100 % after stopping; the phone nearest to the speaker in use 81 % of the time |
| Online meeting, 1 voice at the laptop and 5 online | 30 of 30 sentences, 28 with the right speaker, also with loudspeaker echo |
| Real laptop, Windows 11, Chrome 159, live: a talk of 30 sentences by 6 voices in 143 s | 30 of 30 sentences, 28 with the right speaker, 9 of 10 lines begin within 0.15 s of the truth, no sound lost. In three such runs Chrome forgot 2 or 3 sentences each time; all were asked for again |
| The same talk as a file, on the same laptop | 13 s offline; 39 s with Chrome |
| The same laptop: the guide video (137 s, music under a computer voice) played as a “meeting” at one fifth of the volume | all sentences but the first one written; before the points above it was less than half |
| The Windows program under Wine, capturing sound that was really played | the same sound (0.995 envelope match) from two playback devices, no holes |

## Known limits

- No speaker recognition when several people talk at once.
- Offline text is Bangla only and has no commas.
- Sound from phones and online meetings goes to Chrome's speech recognition only from Chrome 135 on; before that the offline engine takes over. An older Chrome
  listens to the laptop's microphone by itself, and loses a word or two whenever its session is renewed (every 10 to 28 seconds).
- Chrome's service is made by Google and can change at any time.
- Claude's dictation hears only the laptop's own microphone, at most 2 minutes at a time.
- A program that plays sound in WASAPI exclusive mode cannot be captured. Meeting programs do not do this.
- The exe is not signed. Windows warns, and with Smart App Control switched on it does not start at all; `Kalorob-Browser.html` still works then, without
  library, offline text, speakers and phones.
