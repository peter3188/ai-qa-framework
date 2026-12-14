#!/usr/bin/env bash
# Builds a release APK of the Expo app for the Maestro E2E, without EAS (docs/multiplatform.md §7).
# Release builds embed the JS bundle, so no Metro server is needed on the emulator; the generated
# project signs release builds with the debug keystore, which is enough for an emulator.
# Needs `npm ci` in this folder, Java 17+ and the Android SDK (ANDROID_HOME).
set -euo pipefail
cd "$(dirname "$0")/.."
# android/ is generated (Continuous Native Generation) and not committed.
npx expo prebuild --platform android --no-install
cd android
# One ABI for the x86_64 emulator keeps the native build short.
./gradlew --no-daemon assembleRelease -PreactNativeArchitectures=x86_64
ls -l app/build/outputs/apk/release/app-release.apk
