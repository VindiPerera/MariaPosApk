#!/usr/bin/env bash
# Builds the signed APK for shops and checks it. Usage (Git Bash): bash scripts/release.sh
# First raise "version" and "versionCode" in app.json: phones refuse an update without a higher versionCode.
set -euo pipefail
cd "$(dirname "$0")/.."

export JAVA_HOME="${JAVA_HOME:-C:\\Android\\jdk21}" ANDROID_HOME="${ANDROID_HOME:-C:\\Android}"
export CI=1 NODE_ENV=production CMAKE_BUILD_PARALLEL_LEVEL=3 NODE_OPTIONS=--max-old-space-size=2048
# SHA-256 of the release certificate. Public; the same for every version.
CERTIFICATE=b1f2e79fbd5d9701d597c4c38da6fd9acf3c795007d6810a78ef1b7b6310b53d

field() { node -p "require('./app.json').expo.$1"; }
VERSION=$(field version); CODE=$(field android.versionCode); PACKAGE=$(field android.package)
APK=dist/MariaPos-$VERSION.apk
[ ! -e "$APK" ] || { echo "$APK already exists. Raise the version in app.json."; exit 1; }

npx expo prebuild --platform android --no-install
(cd android && ./gradlew.bat :app:assembleRelease --max-workers=3 --build-cache --console=plain \
  -PreactNativeArchitectures=arm64-v8a,armeabi-v7a -Pkotlin.compiler.execution.strategy=in-process </dev/null)

BUILT=android/app/build/outputs/apk/release/app-release.apk
TOOLS=$(ls -d "$(cygpath -u "$ANDROID_HOME")"/build-tools/* | sort -V | tail -1)
"$(cygpath -u "$JAVA_HOME")/bin/java.exe" -jar "$(cygpath -w "$TOOLS/lib/apksigner.jar")" verify --print-certs "$BUILT" | grep -q "SHA-256 digest: $CERTIFICATE" \
  || { echo "STOP: this APK is not signed with the release key. Do not give it to shops."; exit 1; }
INFO=$("$TOOLS/aapt2.exe" dump badging "$BUILT")
grep -q "package: name='$PACKAGE' versionCode='$CODE' versionName='$VERSION'" <<<"$INFO" || { echo "STOP: wrong version in the APK."; exit 1; }
! grep -q application-debuggable <<<"$INFO" || { echo "STOP: this is a debug build."; exit 1; }

mkdir -p dist
cp "$BUILT" "$APK"
echo "Ready: $APK"
sha256sum "$APK"
