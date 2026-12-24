#!/bin/bash
# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Runs the end-to-end tests on Linux: tests/run.sh [basic engines chrome page_only updates meeting guards phone phone_restart phones3 speakers old]
# Before: npm install, npm run build:dev, the engine folder with the Linux libraries (scripts/make_engine.sh --linux) and,
# for all but "updates" and "old", the test voices (tests/audio/README.md). Google Chrome must be installed.
set -uo pipefail
cd "$(dirname "$0")"; ROOT=$PWD/..; TMP=$(mktemp -d); PIDS=(); BAD=0
trap 'kill "${PIDS[@]}" 2>/dev/null; rm -rf "$TMP"' EXIT
serve() { # serve NAME [VAR=value …]: the program with an empty data folder
  local name=$1; shift; mkdir -p "$TMP/$name"; [ ${#PIDS[@]} -gt 0 ] && kill "${PIDS[@]}" 2>/dev/null && sleep 0.5; PIDS=()
  env KL_FAKE_TRANSLATE=1 KL_OLD_ROOT="$TMP/none" "$@" "$ROOT/dist/kalorob-dev" --no-browser --data "$TMP/$name" --engine "$ROOT/engine" --port 47123 >"$TMP/$name.log" 2>&1 & PIDS+=($!)
  for _ in $(seq 25); do sleep 0.3; curl -s -m 1 http://127.0.0.1:47123/api/ping >/dev/null && return; done; echo "the program did not start:"; cat "$TMP/$name.log"; exit 1
}
phone() { java -cp "$ROOT/android/build-test" app.kothalipi.mic.FakePhone audio/talk16_48k.wav 4821 "Galaxy A15 (test)" fake0001 0 >"$TMP/fakephone.log" 2>&1 & PIDS+=($!); sleep 1.5; }
run() { echo "== $*"; if [[ $1 = *=* ]]; then env "$1" node "$2"; else node "$1"; fi || BAD=$((BAD + 1)); }
for t in "${@:-basic engines chrome page_only updates meeting guards phone phone_restart phones3 speakers old}"; do for t in $t; do case $t in
  basic|engines|chrome|speakers) serve "$t"; DATA="$TMP/$t" run "$t.js" ;;
  page_only) run page_only.js ;;
  updates) serve updates KL_RELEASE_BASE=http://127.0.0.1:47999/; run updates.js ;;
  meeting) for m in meet_mic.wav meet_echo.wav; do serve "meeting-$m" KL_FAKE_SYSTEM="$PWD/audio/meet_sys.wav"; run "MIC=$m" meeting.js; done ;;
  guards) serve guards KL_FAKE_SYSTEM="$PWD/audio/meet_sys.wav"; run guards.js ;;
  phone) serve phone; phone; DATA="$TMP/phone" run phone.js ;;
  phone_restart|phones3) serve "$t"; DATA="$TMP/$t" run "$t.js" ;;
  old) mkdir -p "$TMP/earlier"; serve old KL_OLD_ROOT="$TMP/earlier"; echo "== old_folders.py"; python3 -I old_folders.py 47123 "$TMP/old" "$TMP/earlier" || BAD=$((BAD + 1)) ;;
  pictures) serve pictures KL_FAKE_SYSTEM="$PWD/audio/meet_sys.wav" # not a test: makes the pictures of the README and the website
    i=0; for n in "টেবিলের বাঁ পাশ" "টেবিলের মাঝখানে" "টেবিলের ডান পাশ"; do i=$((i + 1)); LC_ALL=C.UTF-8 java -cp "$ROOT/android/build-test" app.kothalipi.mic.FakePhone "audio/table$(echo ABC | cut -c$i).wav" "$i$i$i$i" "$n" "fake$i" 0 >/dev/null 2>&1 & PIDS+=($!); sleep 1.2; done
    run pictures.js ;;
  *) echo "unknown test: $t"; exit 2 ;;
esac; done; done
[ $BAD = 0 ] && echo "== all tests passed" || { echo "== $BAD failed"; exit 1; }
