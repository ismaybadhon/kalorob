# Helping with Kalorob

Reports are the most useful thing right now: what you recorded (how many people, which microphone, which engine), what came out, and what you expected.
Please don't attach recordings of people who have not agreed to it. `kalorob.log` in the `Kalorob-Files` folder often says what went wrong.
Bangla or English, both are fine: [issues](https://github.com/ismaybadhon/kalorob/issues) or ismaybadhon100@gmail.com.

## Code

`npm install`, `npm run build`, and put the `engine` folder next to `dist/Kalorob.exe` ([engine/README.md](engine/README.md)).
[HOW_IT_WORKS.md](HOW_IT_WORKS.md) explains the parts. What we try to keep:

- one main button, few visible controls, everything else behind "…"; plain short Bangla in the menus
- the Go standard library only, no frameworks in the page, no Gradle or AndroidX in the phone app
- "offline" means that nothing leaves the computer

## Tests

They run on Linux with Google Chrome, a JDK and ffmpeg. Chrome's speech recognition is replaced by a stand-in, phones by a small Java program,
the computer's sound by a file.

```
scripts/make_engine.sh --linux     # once
npm run build:dev && android/build_test_phone.sh
tests/run.sh updates old           # these two need no test voices
tests/run.sh                       # everything, about 45 minutes; the voices: tests/audio/README.md
```

## Releasing

Raise `version` in `package.json` (and `VERSION` in `desktop/page/app1.js`), write `kalorob.news` and `.github/release-notes.md`, then on GitHub: Actions, *Release*,
*Run workflow*. It builds everything from the source and leaves a draft on the releases page; publishing it is a click. The file names must stay as they are:
the website and the version check use them.

By sending a change you agree that it is published under the GNU GPL 3.0 or later, like the rest.
