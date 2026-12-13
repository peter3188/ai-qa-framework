# sample-ios

프레임워크 검증용 iOS 샘플 앱(SUT)입니다. 실제 서비스 기능이 아니며, 웹·Android 샘플과 같은
**REQ-001 수량 규칙**을 구현해 한 요구사항이 플랫폼별로 어떻게 검증되는지 보여 줍니다 (`docs/multiplatform.md` §6).

| 구성 | 내용 | 테스트 · 리포트 |
|---|---|---|
| `CartCore` (SwiftPM 타깃) | `validateQuantity`, `CartLine` | Swift Testing → `build/reports/unit*.xml`(JUnit), `build/reports/lcov.info` |
| `App/` (SwiftUI) | 화면 1개. 규칙은 `CartCore` 호출만. `project.yml`(XcodeGen)에서 `.xcodeproj` 생성 | Maestro 흐름 `.maestro/*.yaml` → `build/maestro/report.xml` |

리포트 위치와 실행 명령은 루트 `qa.config.ts`의 `projects`에 선언되어 있고, `qa trace`·`qa gate`·대시보드가 자동으로 읽습니다.
Mutation 도구는 쓰지 않습니다(G7 "해당 없음").

## 추적성 표기

- Swift Testing: 표시 이름 `@Test("[REQ-001:AC1] …")`, 함수 이름 `REQ_001_AC1_…`(대체 표기). JUnit XML에 어느 쪽이 실려도 추적됩니다.
- Maestro: 흐름 `name`에 `[REQ-001:AC1]`, `tags`에 `REQ-001:AC1`.

## 로컬 실행 (macOS + Xcode)

```bash
cd apps/sample-ios
sh scripts/unit.sh          # swift test + JUnit XML + lcov (시뮬레이터 불필요)
brew install xcodegen       # 처음 한 번
sh scripts/e2e.sh           # XcodeGen → xcodebuild(시뮬레이터) → 설치 → Maestro
```

루트에서 프레임워크 경로로 실행하려면 `npm run qa -- run unit --platform ios`처럼 `--platform`을 붙입니다.

## 변경 영향 (SwiftPM 타깃)

| 바뀐 것 | 실행 |
|---|---|
| `Sources/CartCore/**` | 단위 + E2E |
| `Tests/**`만 | 단위만 |
| `Package.swift`, `App/**`, `.maestro/**` 등 타깃 밖 | 단위 + E2E (전체) |

## 범위 밖 (의도적)

- `App/`의 Swift는 커버리지 대상이 아닙니다(UI는 Maestro로 검증). 그래서 G5 diff coverage에서 `ContentView.swift` 변경 라인은 측정 대상에서 빠집니다.
- `.xcodeproj`는 커밋하지 않습니다(CI에서 생성).
