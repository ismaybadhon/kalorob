#!/bin/bash
# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Compiles FakePhone: the network part of the phone app as a normal Java program that "speaks" a WAV file. For the tests.
set -euo pipefail
cd "$(dirname "$0")"; S=src/app/kothalipi/mic
rm -rf build-test && mkdir -p build-test
javac -encoding UTF-8 -d build-test test/app/kothalipi/mic/FakePhone.java "$S"/{MicServer,Ring,Agc,Decimator,WavWriter}.java
echo ok
