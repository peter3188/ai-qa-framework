# 멀티 플랫폼 확장 설계 — Android · iOS · Unity

작성 2026-12-13. 결정자: 저장소 소유자. 로드맵은 `docs/roadmap.md` Phase 10–13.

## 1. 결정 사항

| 항목 | 결정 |
|---|---|
| 지원 대상 | 웹(기존) + **Android, iOS, Unity** |
| 검증 앱(SUT) | 이 저장소에 최소 샘플 3개: `apps/sample-android`, `apps/sample-ios`, `apps/sample-unity` |
| 순서 | 공통 기반 → Android → iOS → Unity |
| Unity 라이선스 | Personal. GitHub Secrets에 `UNITY_LICENSE`·`UNITY_EMAIL`·`UNITY_PASSWORD` 등록 (Phase 13 시작 전) |
| 비용 | 공개 저장소라 표준 GitHub 러너(ubuntu·macOS)는 무료. 유료 SaaS 없음 |

## 2. 현재 구조에서 그대로 쓰는 것과 바꿀 것

핵심 원칙: **Quality Gate·추적성·장애 회귀·flaky·대시보드는 이미 도구 중립 형식**(core의 `TestRunResult`, 라인 커버리지 맵, `MutationRun`)만 읽는다.
그러므로 플랫폼마다 **"결과 → 공통 형식" 어댑터**와 **실행 명령 설정**만 추가하고, 판정 로직은 바꾸지 않는다.

| 구성 요소 | 변경 | 내용 |
|---|---|---|
| 요구사항·장애 문서, Gate 규칙, 대시보드, flaky | 없음 | 공통 형식만 사용 |
| 테스트 결과 | 어댑터 추가 | **JUnit XML**(Gradle, Maestro, xcresult 변환), **NUnit 3 XML**(Unity) |
| 커버리지 | 어댑터 추가 | **JaCoCo XML**(Android), **Cobertura XML**(iOS, xcresult 변환). Unity는 Code Coverage 패키지가 **LCOV를 직접 생성** → 기존 파서 |
| Mutation | 어댑터 추가 | **PIT XML**(Android). iOS는 Muter(실험적, 선택). Unity는 실용적인 도구 없음 → G7 "해당 없음" |
| 실행기 | 설정화 | 지금은 `npx vitest/playwright/stryker` 고정 → `qa.config`의 프로젝트별 명령으로 |
| 변경 영향 분석 | 모듈 단위 그래프 추가 | Gradle 모듈, SwiftPM 타깃, Unity asmdef. 해석 불가 시 전체 실행(기존 fail-safe) |
| 추적성 ID 표기 | 대체 표기 추가 | 식별자만 허용하는 언어용 `REQ_001_AC1`, `INC_2026_001` (§5) |
| AI 테스트 생성 | 후속 | 언어별 프롬프트 프로필(Kotlin·Swift·C#)은 Phase 13 이후 |

## 3. 플랫폼별 도구

| | Android | iOS | Unity |
|---|---|---|---|
| 언어 | Kotlin | Swift | C# |
| 단위 테스트 | JUnit (JVM, Robolectric 선택) → Gradle `build/test-results/**/*.xml` (JUnit XML) | Swift Testing → `swift test --xunit-output` (JUnit XML, 시뮬레이터 불필요) ※ Phase 12에서 결정 | Unity Test Framework EditMode → NUnit 3 XML |
| UI/E2E | **Maestro** (YAML 흐름, `--format junit`) + Android 에뮬레이터 | **Maestro** + iOS 시뮬레이터, 앱 프로젝트는 XcodeGen으로 생성 | Unity Test Framework PlayMode → NUnit 3 XML |
| 커버리지 | JaCoCo XML | `swift test --enable-code-coverage` → `llvm-cov export -format=lcov` (기존 lcov 파서) | Code Coverage 패키지 `generateAdditionalReports` → LCOV |
| Mutation | PIT (`pl.droidsonroids.pitest`, JVM 단위 테스트만) | 없음(Muter는 후속 선택) → G7 해당 없음 | 없음 → G7 해당 없음 |
| CI 러너 | ubuntu + `reactivecircus/android-emulator-runner` | macos-latest | ubuntu + `game-ci/unity-test-runner@v4` (Docker) |
| 모듈 그래프 | `settings.gradle(.kts)` + `project(":x")` 의존성 | `Package.swift` 타깃 의존성 | `*.asmdef`의 `references` |

도구 선택 근거:

- **Maestro**: Android·iOS 공용 YAML이라 두 플랫폼의 E2E를 같은 방식으로 쓰고, JUnit XML을 바로 낸다.
- **PIT**: JVM mutation의 사실상 표준이다. Android 전용 Gradle 플러그인이 유지되고 있다(0.3.0, 2026-10).
- **xcresultparser**: xcresult 하나에서 JUnit과 Cobertura를 모두 뽑는다(2.2.0, 2026-07). Phase 12에서는 쓰지 않았다: 로직을 SwiftPM 패키지로 두면 `swift test`가 JUnit XML(`--xunit-output`)과 llvm-cov 커버리지를 직접 내므로 추가 도구가 필요 없다. XCUITest·`xcodebuild test`를 도입할 때 다시 검토한다.
- **XcodeGen**: SwiftUI 앱의 `.xcodeproj`를 YAML(`App/project.yml`)에서 CI가 생성한다. 손으로 쓴 프로젝트 파일은 리뷰가 어렵고 충돌이 잦다. Tuist보다 설치·설정이 가볍다.
- **GameCI**: Unity CI의 오픈소스 표준이다.

## 4. 프레임워크 변경 설계

### 4.1 결과 어댑터 (`packages/runner`)

| 파일 | 입력 | 출력 |
|---|---|---|
| `junit.ts` | JUnit XML (`testsuites/testsuite/testcase`, `failure`·`error`·`skipped`, `properties`) | `TestRunResult` |
| `nunit.ts` | NUnit 3 XML (`test-run/test-suite/test-case`, `result`, `properties/Category`) | `TestRunResult` (Category → tags) |
| `jacoco.ts`, `cobertura.ts` | XML 커버리지 | 기존 라인 커버리지 맵 (`gate`의 lcov와 같은 구조) |
| `pit.ts` | PIT `mutations.xml` | `MutationRun` (KILLED·SURVIVED·NO_COVERAGE·TIMED_OUT → 기존 상태로 매핑) |

- XML 파서 의존성이 하나 필요하다. 후보는 `fast-xml-parser`(MIT)이며, Phase 10 PR에서 의존성 3대 조건을 확인해 기록한다.
- 경로 정규화: 리포트 안의 경로(패키지명·절대경로)를 저장소 상대 경로로 바꾼다. 예: JaCoCo의 `com/example/cart/Cart.kt` → `apps/sample-android/app/src/main/java/...`. 이를 위해 프로젝트별 `sourceRoots` 설정을 둔다.

### 4.2 프로젝트 선언 (`qa.config`)

npm 워크스페이스는 지금처럼 자동 발견하고, 그 밖의 플랫폼은 명시적으로 선언한다.

```js
export default {
  projects: [
    {
      dir: 'apps/sample-android',
      platform: 'android',
      sourceRoots: ['app/src/main/java'],
      tests: ['app/src/test/**/*.kt'],
      e2e: ['.maestro/**/*.yaml'],
      modules: 'gradle',
      commands: {
        unit: './gradlew testDebugUnitTest jacocoTestReport',
        e2e: 'maestro test .maestro --format junit --output build/maestro.xml',
        mutation: './gradlew pitestDebug',
      },
      reports: {
        tests: [{ format: 'junit', path: 'app/build/test-results/**/*.xml' }],
        e2e: [{ format: 'junit', path: 'build/maestro.xml' }],
        coverage: { format: 'jacoco', path: 'app/build/reports/jacoco/**/*.xml' },
        mutation: { format: 'pit', path: 'app/build/reports/pitest/**/mutations.xml' },
      },
    },
  ],
}
```

- 선언한 프로젝트의 리포트는 `qa gate`·`qa trace`·`qa dashboard collect`가 자동으로 읽는다. 테스트는 `<platform>/<tool>`(예: `android/gradle`)로 표시되어 추적성 매트릭스에서 플랫폼을 구분한다 (Phase 10b).
- lcov `stripPrefix`: 다른 머신의 체크아웃 경로(GameCI는 `/github/workspace/`)를 지우면 나머지는 저장소 기준 경로로 읽는다.
- 변경 영향 분석이 선택한 테스트를 전달하는 방식은 플랫폼마다 다르다(Gradle `--tests`, xcodebuild `-only-testing`, Unity `-testFilter`). 그래서 명령에 `{tests}` 자리표시자를 허용한다.
- 자리표시자를 지원하지 않는 명령은 항상 전체를 실행한다(안전한 기본값).

### 4.3 변경 영향 분석: 모듈 단위

파일 단위 import 그래프(TS/JS)와 달리, 네이티브·Unity는 **모듈 단위**로 판단한다.

- 바뀐 파일 → 소속 모듈 → 그 모듈에 의존하는 모듈들 → 그 모듈들의 테스트
- Gradle은 `settings.gradle(.kts)`의 `include`와 각 `build.gradle(.kts)`의 `project(":x")`를 읽는다. Gradle 실행 없이 정적 파싱하고, 해석할 수 없으면 전체를 실행한다.
- SwiftPM은 `Package.swift`의 `.target(name:dependencies:)`를 읽는다. 변경 영향 분석은 Swift가 없는 ubuntu에서 돌기 때문에 `swift package dump-package` 대신 정적 파싱하고, 해석할 수 없으면 전체를 실행한다.
- Unity는 `*.asmdef`(JSON)의 `name`·`references`를 읽는다. asmdef 밖의 `Assets/` 변경은 `Assembly-CSharp` 전체로 본다.
- 빌드 설정(`build.gradle`, `Package.swift`, `ProjectSettings/`, `Packages/manifest.json`) 변경은 전체 실행 대상이다.

현재 구현:
- `qa.config` `projects` 폴더 안 변경은 "워크스페이스 밖 파일" 전체 실행 규칙에서 빠지고, 그 프로젝트의 명령만 실행 대상이 된다. 프로젝트 폴더 밖으로 옮겨진 파일은 기존처럼 전체 실행이다(11a).
- Gradle 모듈 단위(11b): 프로젝트에 `modules: { graph: 'gradle', tasks, triggers }`를 선언하면 `qa run`이 그래프를 읽어 고른다.

```ts
commands: { unit: './gradlew --no-daemon {modules}', e2e: 'maestro test …', mutation: './gradlew --no-daemon {modules}' },
modules: {
  graph: 'gradle',
  tasks: { ':core': { unit: ':core:test :core:jacocoTestReport', mutation: ':core:pitest' } },  // {modules}가 펼쳐지는 내용
  triggers: { e2e: [':app'] },   // {modules}가 없는 명령: 이 모듈이 영향받을 때만 실행
},
```

| 바뀐 것 | 선택 |
|---|---|
| 모듈 X의 소스 | X + X에 (간접) 의존하는 모듈 |
| 모듈 X의 테스트(`tests` glob) | X만 |
| `settings.gradle*`, `build.gradle*`, `gradle.properties`, `gradle/**`(wrapper·버전 카탈로그), `buildSrc`, `includeBuild` 폴더 | 전체 모듈 |
| 어느 모듈에도 속하지 않는 파일(예: `.maestro/`) | 전체 모듈 |
| `impact.ignore`(문서 등) | 실행 안 함 |
| shadow 모드, mutation `--scope all`, 저장소 전체 실행 사유, 그래프 해석 실패(계산된 `include`, 사용자 지정 `projectDir`, 알 수 없는 `project(...)`) | 전체 모듈 |

- SwiftPM 타깃 단위(Phase 12): `modules: { graph: 'swiftpm', tasks, triggers }`. 모듈 이름은 타깃 이름(`CartCore`)이다. `.target`·`.executableTarget`·`.testTarget`·`.macro`·`.plugin`의 `name`·`path`·`dependencies`(문자열, `.target(name:)`, `.byName(name:)`)를 읽고, 다른 패키지의 `.product`는 무시한다. 이름·의존성이 리터럴이 아니면(변수, `map`) 전체 실행. 빌드 설정은 `Package.swift`, `Package@swift-*.swift`, `Package.resolved`. 샘플은 `{modules}` 없이 `triggers`만 쓴다: 테스트만 바뀌면 시뮬레이터 E2E를 건너뛴다.

선택 결과는 `qa run … --dry-run`과 실행 라벨(`unit: apps/sample-android (android) [:app :core]`)에 나온다.

### 4.4 CI

- 플랫폼 잡은 `qa run … --platform <name>`으로 자기 플랫폼만 실행한다. npm 잡은 `--platform npm`. `--platform`이 없으면 전부 실행한다(로컬 기본값).
- 워크스페이스 단위로 나눌 때는 `--workspace <dir,…>`(npm 워크스페이스 또는 `projects` 폴더)로 계획을 좁힌다. shadow unit의 루트 단계(`npm run test:unit`)는 선택한 워크스페이스마다 나뉜다. 모르는 이름은 오류. `--list-workspaces`는 계획이 실행될 워크스페이스를 JSON 배열로 출력하고 아무것도 실행하지 않는다 — CI matrix 입력용(예: 전체 mutation을 워크스페이스별 잡으로 병렬 실행).
- `qa run … --dry-run`은 실행 계획(`N step(s)`)만 출력한다. CI는 이것으로 JDK·에뮬레이터 같은 무거운 준비를 건너뛸지 정한다.
- Android는 별도 `android.yml` 대신 `ci.yml`의 `android` 잡으로 두었다. quality-gate가 같은 실행의 `needs`로 결과를 받아야 G0·G2가 한 번에 판정되기 때문이다(워크플로를 나누면 다른 실행의 artifact를 기다려야 함). iOS·Unity도 같은 방식을 따른다.
- 각 워크플로는 `qa impact` 결과에서 자기 플랫폼이 영향받았을 때만 무거운 작업(에뮬레이터·시뮬레이터·Unity)을 실행한다.
- 결과는 `<platform>-reports` artifact로 올리고, `ci.yml`의 quality-gate가 모아서 한 번에 판정한다. 플랫폼 잡도 G0의 잡 목록에 들어간다.
- 재사용 워크플로 `qa.yml`은 지금 npm만 실행한다(`--platform npm`). 플랫폼 입력(`platforms`)은 iOS·Unity까지 패턴이 굳은 뒤 추가한다.

## 5. 추적성 ID 표기 (플랫폼별)

| 플랫폼 | 요구사항 표기 | 장애 표기 |
|---|---|---|
| Kotlin (JUnit 5) | `@DisplayName("[REQ-001:AC1] rejects zero")` 또는 ``fun `REQ_001_AC1 rejects zero`()`` (JVM에서는 메서드 이름에 `[`·`]`·`:`를 쓸 수 없음) | `@DisplayName("@INC-2026-001 …")` 또는 `INC_2026_001` |
| Swift Testing | `@Test("[REQ-001:AC1] rejects zero")` | `@Test("@INC-2026-001 …")` |
| XCTest | `func test_REQ_001_AC1_rejectsZero()` ← **대체 표기** | `test_INC_2026_001_…` |
| Unity NUnit | `[Category("REQ-001:AC1")]` (카테고리 → 태그) | `[Category("INC-2026-001")]` |
| Maestro | 흐름 파일의 `tags: ["REQ-001:AC1"]` | `tags: ["INC-2026-001"]` |

대체 표기 `REQ_001_AC1`, `INC_2026_001`은 식별자에 `-`·`:`·`[`를 쓸 수 없는 언어용이다. 기존 표기와 같은 ID로 해석하며, 앞뒤가 영문자·숫자가 아닐 때만 인식한다(`test_REQ_001_AC1_x`는 인식, `PREREQ_001`·`REQ_001x`는 무시). 변경 영향 분석의 장애 테스트 항상 실행과 `qa incident lint`도 이 표기를 인식한다.

## 6. 샘플 앱 (SUT)

세 샘플은 **웹 샘플과 같은 수량 규칙(REQ-001)** 을 구현한다. 하나의 요구사항이 플랫폼 4곳에서 어떻게 검증되는지 추적성 매트릭스에서 비교할 수 있다.
Unity는 게임 맥락에 맞춰 "인벤토리 아이템 수량"으로 표현한다.

- 추적성 리포트에 **플랫폼 열**을 추가한다. 테스트가 어느 프로젝트에서 나왔는지는 리포트 위치로 알 수 있다.
- 샘플은 기능 구현이 아니라 프레임워크 검증용이다. 화면 1개와 로직 1개 수준으로 유지한다.
- iOS 샘플(Phase 12, `apps/sample-ios`): SwiftPM 패키지 `CartCore`(REQ-001 규칙) + Swift Testing 테스트 + SwiftUI 앱(`App/`, XcodeGen) + Maestro 흐름 5개. 단위 테스트는 macOS 호스트에서 `swift test`로 돌아 시뮬레이터가 필요 없고, E2E만 시뮬레이터를 쓴다. 앱 화면 코드(`App/`)는 커버리지 대상이 아니다(Maestro로 검증).
- Unity 샘플은 Unity 6 LTS 최소 프로젝트(`Assets/`, `Packages/manifest.json`, `ProjectSettings/`)이며, `Library/`는 커밋하지 않는다.

## 7. JS 크로스 플랫폼 클라이언트 — Electron · React Native (2026-12-13 추가)

TypeScript로 작성되므로 파일 단위 변경 영향 분석·StrykerJS·lcov 커버리지는 그대로 동작한다. 차이는 테스트 실행기와 E2E 환경이다.

| | Electron | React Native (Expo 포함) |
|---|---|---|
| 단위 테스트 | Vitest (main·renderer 로직) → 기존 어댑터 | **Jest**(템플릿 기본) → `jest-junit`으로 JUnit XML → Phase 10 JUnit 어댑터. Vitest(`vitest-native`)는 커뮤니티 플러그인이라 선택 사항 |
| E2E | Playwright `_electron.launch` (Playwright 기준 **실험적** 지원). Linux CI는 `xvfb-run`, `workers: 1` | **Maestro** + Android 에뮬레이터·iOS 시뮬레이터 (Phase 11·12 인프라 재사용) |
| Mutation | StrykerJS + vitest-runner (기존) | StrykerJS + `@stryker-mutator/jest-runner` → 기존 Stryker 어댑터 |
| 커버리지 | V8 → lcov (기존) | Jest(istanbul) → lcov (기존) |
| 변경 영향 분석 | 기존 TS 그래프 | 플랫폼 확장자(`.ios.tsx`, `.android.tsx`, `.native.tsx`) 해석, Babel `module-resolver` 별칭, Expo Router 파일 라우트 추가 필요 |

계획: **Phase 14**에서 `apps/sample-electron`, `apps/sample-react-native`(Expo)를 추가한다. React Native E2E는 Phase 11·12의 에뮬레이터·시뮬레이터 잡을 재사용하므로 그 뒤에 진행한다.

### 7.1 Electron 구현 (14a)

- **npm workspace로 둔다** (`qa.config projects` 선언 아님). `apps/*` workspace라 변경 영향 분석(TS 그래프), unit·e2e·mutation 잡, 추적성·Gate가 웹 앱과 똑같이 적용된다. 별도 CI 잡이 필요 없다.
- 구조: `src/quantity.ts`(REQ-001 규칙) · `src/main.ts`(메인 프로세스) · `src/renderer.ts` + `index.html`(창). `tsc`로 `dist/`에 빌드(`rewriteRelativeImportExtensions`), 번들러 없음.
- 단위: Vitest `[REQ-001:ACn]` + Stryker(규칙 파일만). 커버리지도 규칙 파일만 — UI는 E2E가 맡는다(모바일 샘플과 같은 원칙, G5는 측정 안 된 파일을 건너뜀).
- E2E: Playwright `_electron.launch`로 빌드된 앱 실행, `@REQ-001:ACn` 태그. Linux에서 `DISPLAY`가 없으면 `scripts/e2e.mjs`가 `xvfb-run -a`로 감싼다. CI 러너는 Electron 내장 Chromium의 setuid 샌드박스를 쓸 수 없어 `--no-sandbox`(CI에서만).
- 참고: 모든 `npm ci`가 Electron 바이너리(약 100MB)를 내려받는다(`--ignore-scripts` 잡 제외). CI 시간이 문제가 되면 e2e 외 잡에 `ELECTRON_SKIP_BINARY_DOWNLOAD=1`을 둔다.

### 7.2 React Native 구현 (14b)

- **npm workspace가 아닌 선언 프로젝트**로 둔다: `apps/sample-react-native`는 자체 `package.json`·`package-lock.json`을 가지고, `qa.config.ts` `projects`에 `platform: 'react-native'`로 선언한다. Expo·React Native는 설치 크기가 커서 workspace로 두면 모든 잡의 `npm ci`가 느려지기 때문이다. 이를 위해 루트 `workspaces`를 `apps/*`에서 **명시 목록**으로 바꿨다(새 npm 앱을 추가할 때 목록에 넣는다).
- 단위: 규칙 `src/quantity.ts`를 Vitest로 검증하고 JUnit(`build/junit.xml`)·lcov(`build/lcov/`)로 낸다 → 기존 JUnit·lcov 어댑터. `jest-junit`은 6개월 내 릴리스 규칙을 만족하지 않아 쓰지 않는다.
- Mutation: Stryker(vitest-runner) JSON → 선언 프로젝트용 `stryker` 형식(`reports.mutation[].format`)을 추가했다. 보고서는 `build/` 아래에 두어 CI의 workspace 탐색 경로(`*/reports/mutation/mutation.json`, `*/coverage/lcov.info`)와 겹치지 않게 했다(이중 집계 방지).
- 변경 영향: 선언 프로젝트이므로 폴더 단위(바뀌면 프로젝트 전체). 플랫폼 확장자(`.ios.tsx`)·별칭 해석은 모듈 단위 선택이 필요해질 때 추가한다.
- lockfile: 오프라인 작업 환경을 위해 `bootstrap-lockfile.yml`이 workspace 밖 `apps/*` npm 프로젝트의 lockfile을 만들고, Expo 프로젝트는 `expo install --fix`로 SDK에 맞는 버전을 맞춘다.

### 7.3 React Native 화면 E2E (14c)

- 빌드: `scripts/build-android.sh` = `npx expo prebuild --platform android --no-install` → `./gradlew assembleRelease -PreactNativeArchitectures=x86_64`. Continuous Native Generation이라 `android/`는 커밋하지 않고(`.gitignore`) CI에서 매번 생성한다. Release 빌드는 JS 번들을 APK에 내장하므로 에뮬레이터에 Metro 서버가 필요 없고, 생성된 템플릿은 release를 debug 키스토어로 서명하므로 스토어 배포용이 아닌 테스트 설치에는 충분하다. EAS(유료 구독 가능 서비스)는 쓰지 않는다.
- 실행: `.github/actions/android-e2e`를 재사용한다. 입력 `project`·`platform`·`build`·`apk`를 추가했고 기본값은 기존 Android 샘플 그대로다.
- 흐름: `.maestro/req-001-ac*.yaml`(appId `dev.aqf.sample.rn`). React Native의 `testID`는 Android에서 Maestro `id`로 찾는다. 키보드가 버튼을 가리지 않도록 `hideKeyboard` 후 `변경`을 누른다. 결과는 JUnit(`build/maestro/report.xml`, tool `maestro`) → 추적성에 `react-native/maestro`로 표시.
- 비용: 네이티브 빌드(약 5–6분) + 에뮬레이터 때문에 PR에서는 enforce 선택(이 폴더가 바뀌었거나 전체 실행)일 때만 돈다. iOS 시뮬레이터 E2E는 Android와 같은 흐름이 이미 화면을 검증하므로 추가하지 않았다(필요 시 `expo prebuild --platform ios` + `ios-e2e` 재사용).

## 8. 리스크와 대응

| 리스크 | 대응 |
|---|---|
| Unity Personal 라이선스 활성화 실패·만료 (수동 활성화 중단, 2FA) | GameCI v4 방식(라이선스 파일 + 계정) 사용. 실패 시 Unity 잡만 "건너뜀"으로 보고하고 Gate는 다른 플랫폼으로 판정. 설정 가이드를 문서화 |
| 에뮬레이터·시뮬레이터 E2E의 불안정성 | 재시도 1회 + nightly flaky 감지(Phase 9b-2)로 관리, 필요 시 격리 |
| macOS 러너 동시 실행 제한(5개)·속도·미할당 | iOS 잡은 영향받을 때만 실행: `impact` 잡(ubuntu)이 `qa run --platform ios --dry-run`으로 미리 계획하고, 선택된 단계가 없으면 macOS 러너를 요청하지 않는다(잡 skipped → G0 통과). PR에서는 iOS 단위 테스트도 shadow가 아니라 영향 선택(enforce)을 쓴다. main push·nightly는 전체 실행. 단위 테스트는 SwiftPM으로 시뮬레이터 없이 |
| Playwright Electron 지원이 실험적 | E2E 범위를 앱 실행·주요 흐름으로 제한하고, 로직은 Vitest 단위 테스트로 검증 |
| iOS·Unity mutation 도구 성숙도 | iOS Muter는 선택 기능(기본 꺼짐), Unity는 G7 "해당 없음". Gate 판정에 쓰지 않음 |
| 저장소 크기·CI 시간 증가 | 플랫폼별 영향 기반 실행, 캐시(Gradle·Unity Library·SwiftPM) 사용 |

## 9. 사용자 작업

- Phase 10–12: 없음
- Phase 13 시작 전: Unity Personal 라이선스 Secrets 3개 등록. 절차는 Phase 13 PR에서 안내한다. **현재 보류**(2026-12-14, Unity 계정 없음) — `docs/roadmap.md` Phase 13.
