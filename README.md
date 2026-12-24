<p align="center"><img src="desktop/icon-256.png" width="96" alt=""></p>
<h1 align="center">Kalorob · কলরব</h1>
<p align="center">Records a discussion and writes down who said what. Bangla and English, on Windows, free.</p>
<p align="center">
<a href="https://ismaybadhon.github.io/kalorob/">Website</a> ·
<a href="https://github.com/ismaybadhon/kalorob/releases/latest">Download</a> ·
<a href="README.bn.md">বাংলায় পড়ুন</a>
</p>

![Kalorob writing down a meeting, with the speakers on the right](docs/img/recording.png)

There are plenty of tools that turn English speech into text. For Bangla there are few, and the ones that also tell you
who was speaking mostly cost money every month. Kalorob is one folder you unzip and run. Nothing to install, no account.

## What it does

- **Live text** in Bangla or English while it records, and an MP3 of the whole talk.
- **Who said what.** It tells people apart by voice (tested with up to 22 voices) and calls them Participant 1, 2, 3. Type a
  name once and every line of that person changes.
- **Online meetings.** Zoom, Google Meet, Teams or anything else that comes out of the computer: it writes your side and
  the other side. No bot joins the call.
- **Phones as microphones.** With the small Android app, one to six phones on the table send their sound to the laptop over Wi-Fi.
  Whoever is speaking, the nearest phone is used.
- **Works without internet** for Bangla. Choose "offline" and no audio leaves the computer.
- **Old recordings** (M4A, MP3, WAV, OGG) become text too.
- **Word export** with names and times, plus a library, search and replace, notes, bookmarks, translation, and a word list for
  the names it keeps getting wrong.

The menus are in Bangla.

## Start

1. Download `Kalorob-Windows.zip` from the [latest release](https://github.com/ismaybadhon/kalorob/releases/latest) and extract all of it.
2. Double-click `Kalorob.exe`. Windows shows a blue warning the first time, because the program is not signed
   (a certificate costs money every year): *More info*, then *Run anyway*.
3. Allow the microphone and press the red button.

You need 64-bit Windows 10 or 11 and Google Chrome.

## Who does the writing

| Engine | Languages | Where the audio goes |
|---|---|---|
| Chrome's speech recognition (default) | Bangla, English | to Google |
| Offline | Bangla | stays on the computer |
| Gemini, with your own API key | Bangla, English | to Google |
| Claude's dictation (Quick write in Claude Desktop) | what Claude supports | to Anthropic |

If the internet drops while Chrome is writing, the offline engine takes over and hands back when it returns.
If you chose offline yourself, it never switches to an online engine.

## What to expect

Expect to correct the text. In our tests the offline engine and Chrome did equally well: about one Bangla word in five was wrong, both with
computer-made voices and with 18 sentences that real people had read aloud (19 % offline, 20 % with Chrome; a good part of that is only spelling).
The makers of the offline model report 17 to 33 %. Free talk in a noisy room will be worse. Voices are told apart well when people speak one after
the other, and badly when they talk over each other.
[HOW_IT_WORKS.md](HOW_IT_WORKS.md) has the measurements.

Tell people that you are recording and ask if they agree. In an online meeting nobody can see that Kalorob is listening.

## Privacy

Recordings, texts and voice prints are files in the `Kalorob-Files` folder next to the program. There is no server of ours.
What goes to other companies depends on the engine you choose (table above). Translation sends the text to Google Translate; with the
offline engine it is off unless you agree again. Phones send their sound unencrypted over your own Wi-Fi, so use a network or hotspot you trust.

From the second start Kalorob asks whether it may look for new versions. If you say yes it fetches a small file from this repository
once a day. GitHub counts how often that file is fetched, and that is how the website knows how many people use Kalorob.
Nothing about you or your recordings is sent. As with any website, GitHub sees your IP address. Say no and it never happens;
with the offline engine it never happens either.

## Build it yourself

Go 1.24 or newer and Node 20 or newer, on any system:

```
npm install
npm run build        # dist/Kalorob.exe
```

Copy the `engine` folder of the release zip next to the exe, or make it from the original projects ([engine/README.md](engine/README.md)).
The phone app is plain Java without Gradle: [android/build_apk.sh](android/build_apk.sh). Tests: [CONTRIBUTING.md](CONTRIBUTING.md).

The Windows program is written in Go with nothing but the standard library. It opens a page in a Chrome window and does the
offline speech recognition, the voice matching and the phone connections behind it.

## Help wanted

Try it with a real group and [tell us what went wrong](https://github.com/ismaybadhon/kalorob/issues), in Bangla or English.
Bangla dialects, English menus and commas in the offline text are the biggest gaps.

## Licence and thanks

Made by **Md Ismay Azam Badhon** with Claude. [ismaybadhon.github.io](https://ismaybadhon.github.io) · ismaybadhon100@gmail.com

Kalorob is free software under the [GNU GPL 3.0](LICENSE) or later: use it, share it, change it, and share your changes the same way.
There is no warranty. It stands on [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), [ONNX Runtime](https://github.com/microsoft/onnxruntime),
the Bangla model of [Vosk](https://alphacephei.com/vosk/), [WeSpeaker](https://github.com/wenet-e2e/wespeaker),
[lamejs](https://github.com/zhuker/lamejs) and the typeface [Anek Bangla](https://github.com/EkType/Anek).
Their licences are in [engine/LICENSES.txt](engine/LICENSES.txt).

Zoom, Google Meet, Microsoft Teams, Chrome, Gemini and Claude belong to their owners. Kalorob is not connected with any of them.
