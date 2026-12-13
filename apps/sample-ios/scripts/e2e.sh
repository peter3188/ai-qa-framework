#!/bin/sh
# Builds the SwiftUI app for the simulator, installs it on a booted iPhone simulator and runs the
# Maestro flows (.maestro/) → build/maestro/report.xml. Needs Xcode, XcodeGen and Maestro.
set -eu
mkdir -p build/maestro

xcodegen generate --spec App/project.yml --quiet
xcodebuild -project App/SampleCart.xcodeproj -scheme SampleCart -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath build/derived CODE_SIGNING_ALLOWED=NO build -quiet

# Newest iOS runtime, first iPhone (simctl JSON is read with node: the qa CLI needs it anyway).
udid=$(xcrun simctl list devices available --json | node -e '
  const { devices } = JSON.parse(require("fs").readFileSync(0, "utf8"))
  const runtimes = Object.keys(devices).filter((r) => r.includes("iOS")).sort().reverse()
  for (const r of runtimes) {
    const phone = devices[r].find((d) => d.name.startsWith("iPhone"))
    if (phone) { console.log(phone.udid); process.exit(0) }
  }
  process.exit(1)
')
xcrun simctl boot "$udid" 2>/dev/null || true
xcrun simctl bootstatus "$udid" -b
xcrun simctl install "$udid" build/derived/Build/Products/Debug-iphonesimulator/SampleCart.app

maestro --device "$udid" test --format junit --output build/maestro/report.xml .maestro/
