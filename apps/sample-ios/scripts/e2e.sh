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

run_flows() {
  maestro --device "$udid" test --format junit --output build/maestro/report.xml .maestro/
}
# Maestro's XCTest driver sometimes never comes up on hosted macOS runners ("iOS driver not ready
# in time"). Retry once on a freshly booted simulator, like Playwright's `retries: 1` in CI: a real
# assertion failure fails again, an infrastructure hiccup does not.
if ! run_flows; then
  echo "::warning::Maestro failed; rebooting the simulator and retrying once"
  xcrun simctl shutdown "$udid" || true
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b
  run_flows
fi
