#!/bin/bash
# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Makes all test voices. See README.md
set -euo pipefail
cd "$(dirname "$0")"
[ -f voices_en.npz ] || python3 voices_en.py
[ -f voices_bn.npz ] || python3 voices_bn.py
python3 talk16.py 16 5 talk16; ffmpeg -v error -y -i talk16.wav -ar 48000 talk16_48k.wav
python3 table3.py; python3 talk_bn.py; python3 meeting.py
ls -la ./*.wav
