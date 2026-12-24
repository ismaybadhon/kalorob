#!/bin/bash
# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Builds Kalorob-Mic.apk without Gradle: aapt -> javac -> dex -> aapt -> zipalign -> apksigner.
# Needs a JDK, the Android tools (Debian/Ubuntu: apt install aapt zipalign apksigner dalvik-exchange) and android.jar of API 34.
#   ANDROID_JAR   android.jar, if it is not in $ANDROID_HOME/platforms/android-34
#   KEYSTORE      signing key; KEYSTORE_PASS_FILE holds its password. Without them your own new key is made here.
# Android only updates an installed app when the new one is signed with the same key, so an app you build yourself
# cannot replace the one from the release page: uninstall that one first.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_JAR:-${ANDROID_HOME:-$HOME/Android/Sdk}/platforms/android-34/android.jar}"
KEYSTORE="${KEYSTORE:-my-key.keystore}"; PASS_FILE="${KEYSTORE_PASS_FILE:-my-key.pass}"; ALIAS="${KEY_ALIAS:-kothalipi}"
OUT=build
test -f "$SDK" || { echo "android.jar not found: $SDK (set ANDROID_JAR)"; exit 1; }
rm -rf "$OUT" && mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"
quiet() { "$@" 2>&1 | { grep -v "^Picked up" || true; }; }
if [ ! -f "$KEYSTORE" ]; then
  head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20 > "$PASS_FILE"
  quiet keytool -genkeypair -keystore "$KEYSTORE" -storepass "$(cat "$PASS_FILE")" -keypass "$(cat "$PASS_FILE")" -alias "$ALIAS" \
    -keyalg RSA -keysize 2048 -validity 12000 -dname "CN=Kalorob Mic (own build)"
fi
PASS=$(cat "$PASS_FILE")
aapt package -f -m -J "$OUT/gen" -M AndroidManifest.xml -S res -I "$SDK"
quiet javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$SDK" -classpath "$SDK" -Xlint:-options -Xlint:deprecation \
  -d "$OUT/classes" "$OUT"/gen/app/kothalipi/mic/R.java src/app/kothalipi/mic/*.java
test -f "$OUT/classes/app/kothalipi/mic/MainActivity.class"
quiet dalvik-exchange --dex --min-sdk-version=23 --output="$OUT/dex/classes.dex" "$OUT/classes"
test -f "$OUT/dex/classes.dex"
aapt package -f -M AndroidManifest.xml -S res -A assets -I "$SDK" -F "$OUT/unsigned.apk" -0 arsc
(cd "$OUT/dex" && aapt add ../unsigned.apk classes.dex >/dev/null)
zipalign -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
quiet apksigner sign --ks "$KEYSTORE" --ks-pass "pass:$PASS" --key-pass "pass:$PASS" --ks-key-alias "$ALIAS" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --out "$OUT/Kalorob-Mic.apk" "$OUT/aligned.apk"
quiet apksigner verify --verbose --print-certs "$OUT/Kalorob-Mic.apk" | head -12
ls -la "$OUT/Kalorob-Mic.apk"
