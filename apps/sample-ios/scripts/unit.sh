#!/bin/sh
# REQ-001 unit tests (Swift Testing) → JUnit XML and lcov with project-relative paths,
# the files qa.config.ts `reports` reads. Runs on macOS with Xcode (`swift test` + llvm-cov).
set -eu
mkdir -p build/reports
rm -f build/reports/*.xml build/reports/lcov.info

status=0
# Swift Testing writes unit-swift-testing.xml next to the XCTest file unit.xml.
swift test --enable-code-coverage --xunit-output build/reports/unit.xml || status=$?

bin=$(swift build --show-bin-path)
tests="$bin/SampleCartPackageTests.xctest/Contents/MacOS/SampleCartPackageTests"
if [ -f "$tests" ] && [ -f "$bin/codecov/default.profdata" ]; then
  xcrun llvm-cov export -format=lcov "$tests" \
    -instr-profile "$bin/codecov/default.profdata" \
    -ignore-filename-regex '(\.build|/Tests)/' |
    sed "s#^SF:$PWD/#SF:#" > build/reports/lcov.info
fi
exit "$status"
