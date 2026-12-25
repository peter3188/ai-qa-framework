# 개발 로드맵 — AI-QA Framework

> 상태: v0.3 (2026-12-13) · 기간은 1인 기준 추정치 · 진행 상태는 이 표가 기준

## 한눈에 보기

두 트랙으로 진행한다. **트랙 A**(플랫폼 확장)와 **트랙 B**(Autonomous Black-box QA)는 서로 다른 패키지·워크플로를 쓰므로 순서와 관계없이 병행할 수 있다.

### 기반 + 트랙 A

| Phase | 이름 | 핵심 산출물 | 상태 |
|---|---|---|---|
| 0 | 분석·설계 | CLAUDE.md, architecture / roadmap / qa-strategy | 완료 |
| 1 | 기반 구축 | 모노레포, sample-app, Vitest·Playwright, 기본 CI | 완료 |
| 2 | 요구사항·추적성 | REQ 형식, 파서, 추적성 매트릭스 | 완료 |
| 3 | 변경 영향 분석 | `qa impact` L1~L3, 선택 실행(shadow) | 완료 |
| 4 | 결과 정규화 + Quality Gate v1 | 정규화, diff coverage, PR 코멘트 | 완료 |
| 5 | Mutation Testing | Stryker incremental, Gate v2 | 완료 |
| 6 | AI 테스트 생성 | `qa testgen`(로컬 LLM), 생성→검증 루프 | 완료 |
| 7 | 장애 기반 회귀 | INC 형식, Issue→PR 자동화, 보호 규칙 | 완료 |
| 8 | QA 대시보드 | Nuxt SPA 대시보드, `qa-data` 이력, GitHub Pages | 완료 |
| 9 | 재사용·안정화 | CLI 번들 v0.1.0, `qa.yml`, flaky 격리, Node 24, 위험도 기반 자동 머지 | 완료 (Vitest 5 전환은 별도 PR 대기) |
| 10 | 멀티 플랫폼 공통 기반 | JUnit·NUnit·PIT·JaCoCo·Cobertura 어댑터, `qa.config projects` | 완료 |
| 11 | Android | 샘플 앱, `android` CI 잡, `qa run --platform`, Gradle 모듈 단위 선택, wrapper, nightly | 완료 (11b PR 검토 중) |
| 12 | iOS | SwiftPM·SwiftUI 샘플, `ios` 잡, SwiftPM 타깃 그래프 | 진행 (PR 검토 중) |
| 13 | Unity | Unity 6 샘플, GameCI | **보류** (Unity 계정 없음, 2026-12-14) |
| 14 | Electron · React Native | 두 샘플 | 완료 (14a Electron · 14b RN 단위·mutation · 14c RN 화면 E2E) |

### 트랙 B — Autonomous Black-box QA (설계: `docs/blackbox-qa.md`)

| Phase | 이름 | 핵심 산출물 | 추정 | 의존 | 상태 |
|---|---|---|---|---|---|
| B0 | 설계 | `docs/blackbox-qa.md`, ADR-021~027 | — | — | 완료 (#22) |
| B1 | 브라우저 기반·안전 | core 스키마·인터페이스, `packages/browser`(in-process), 환경 허용·요청 차단, 저널·체크포인트, 일반 오라클, 결정적 정책 | 2주 | B0 | 완료 (#24·#27·#29) |
| B2 | 평가 샘플 | `apps/sample-shop`, 결함 카탈로그 20개, `qa explore eval`(기준선) | 1.5주 | B1 | 완료 (#31) |
| B3 | 명세 기반 테스트 | `design` 모드, 기법별 후보 생성, 명세·일관성 오라클, 판정 5종, Replayer·최소화 | 2주 | B2 | 완료 (#34) — 탐지율 80%, 대조군 오탐 0 |
| B4 | LLM 탐색 | LLM 정책, `explore` 모드(차터·투어·오류 추정), 토큰 예산, resume | 2주 | B3 | PR 검토 중 (#41) — LLM 탐지율 85% vs 결정적 80%, 기본값은 결정적 유지 |
| B5 | 회귀 전환 | `promote`(INC 초안·Playwright 회귀 스펙·기획 확인 Issue), 판정 → `TestRunResult` → 추적성 | 1.5주 | B3 | 완료 (#37 → #38) |
| B6 | 운영 연동 | `explore.yml` nightly, 대시보드 섹션, Playwright MCP 어댑터, G11·G12(warn) | 1.5주 | B4, B5 | 구현 완료 — DoD(nightly 2주) 판정 대기(2027-01-03 무렵), MCP 어댑터 보류 |

---

## Phase 0 — 분석·설계
- 저장소 분석(Unity 프로젝트로 확인), 아키텍처·ADR, 버전 조사, QA·CI 설계.
- 저장소 배치: 신규 저장소 `ai-qa-framework`로 결정.
- Nuxt 4 채택 승인 (2026-12-12).

## Phase 1 — 기반 구축
작업
- npm workspaces 루트 `package.json`, `engines.node: ">=22.21"`, `.nvmrc`(22)
- `apps/sample-app`: Nuxt 4 최소 앱 + 테스트 대상 도메인 1개(예: 장바구니 composable + 페이지 2개)
- Vitest 프로젝트 분리: `unit`(node), `nuxt`(@nuxt/test-utils 환경)
- Playwright: chromium 기본, nightly에서 firefox/webkit
- ESLint(flat) + Prettier + `vue-tsc` typecheck, `dependency-cruiser` 규칙
- `ci.yml` v0: install → lint → typecheck → unit → e2e (전체 실행)
- Renovate 설정, 브랜치 보호(main 직접 push 금지, 필수 체크)

완료 기준(DoD)
- 깨끗한 클론에서 `npm ci && npm test`가 Node 22/24 모두 통과
- PR에서 CI 녹색, 실패 시 Playwright trace가 artifact로 남음
- 모든 의존성 버전을 `npm view`로 재확인해 `docs/architecture.md` §6 업데이트

## Phase 2 — 요구사항·추적성
- `requirements/REQ-*.md` 템플릿과 lint(필수 필드, ID 중복)
- `packages/requirements`: 파서, 테스트 결과(CTRF)에서 REQ 태그 추출
- `qa trace` → 추적성 매트릭스(JSON + Markdown)
- sample-app 요구사항 5개 작성, 기존 테스트에 태그 부여

DoD: 미커버 수용 기준(AC)이 리포트에 정확히 표시됨(픽스처 기반 단위 테스트로 검증).

결과(2026-12-12): `packages/requirements`(파서·lint·매트릭스), `packages/runner`(Vitest/Playwright JSON 어댑터), `packages/cli`(`qa req lint`, `qa trace`), CI `trace` 잡(Job Summary 출력, 알 수 없는 참조 시 실패). sample-app REQ 5개 · AC 15개 모두 커버.

## Phase 3 — Git Diff 기반 변경 영향 분석
- L1: `simple-git` 변경 파일 목록, rename 처리
- L2: `vitest related`, Playwright `--only-changed`, Nuxt auto-import 맵(`.nuxt/*.d.ts`)
- L3: REQ `components` glob → 영향 REQ → E2E 태그 grep
- 폴백 규칙(설정·의존성 파일 변경 시 전체 실행)
- `qa impact --base origin/main --json`

DoD
- 픽스처 저장소(가짜 git 이력)로 시나리오 10개 이상 테스트: composable 변경, 컴포넌트 auto-import, 페이지 변경, 설정 변경(폴백) 등
- **누락률 측정**: nightly 전체 실행에서 실패했는데 PR 선택 실행에 포함되지 않았던 테스트 수 = 0 목표

결과(2026-12-12): `packages/impact`(git diff, 의존 그래프, Nuxt 자동 import·컴포넌트, 분석, 검증), `qa impact` / `qa impact verify` / `qa run unit|e2e`, CI `impact` 잡. 시나리오 테스트 19개(실제 git 저장소 테스트 포함). nightly 대신 **매 PR shadow 측정**으로 누락률을 잰다(ADR-014). enforce 전환 기준: shadow 모드에서 PR 20건 연속 누락 0.

## Phase 4 — 결과 정규화 + Quality Gate v1
- `packages/runner`: Vitest/Playwright 결과 → CTRF, 커버리지 lcov 수집
- diff coverage 계산(lcov × git diff 라인)
- `packages/gate`: 규칙 엔진, `qa.config.ts` 정책, Job Summary + PR 스티키 코멘트(gh CLI)
- `quality-gate` 를 필수 체크로 등록

DoD: 의도적으로 나쁜 PR(테스트 없는 변경, `.only`, 실패 테스트)이 각각 올바른 사유로 차단됨.

결과(2026-12-12): `packages/gate`(diff·lcov 파서, 규칙 G0~G10, 판정, Markdown), `qa gate`, `qa.config.ts` 로더, CI `quality-gate` 잡 + PR 스티키 코멘트. 데모 PR로 차단 확인(PR 본문 참고).

## Phase 5 — Mutation Testing
- Stryker + vitest-runner, `--incremental`, 캐시는 `actions/cache`
- PR: 변경 소스 파일만 `--mutate`, nightly: 전체
- Gate v2: 변경 파일 mutation score 임계값
- 생존 mutant를 PR 코멘트에 상위 N개 표시

DoD: PR 경로 mutation 단계 ≤ 5분(sample-app 기준), 전체 결과는 대시보드용 JSON으로 저장.

결과(2026-12-12): StrykerJS 10.1.1, 워크스페이스별 `stryker.config.json`, `qa run mutation --scope changed|all`, Stryker JSON 어댑터, G7(error) 활성화.
첫 전체 실행 점수(기준선): sample-app 95.4% · runner 90.5% · requirements 80.2% · impact 75.7% · cli 74.1% · gate 71.9% · **core 50.2%**(zod 스키마 기본값 문자열 mutant가 대부분 생존 → 후속 과제). 전체 실행 약 7분, sample-app 24초.

## Phase 6 — AI 테스트 생성
- `packages/testgen`: `LlmProvider`(claude-code / openai-compatible / none)
- 프롬프트 템플릿: 테스트 설계 표 → 코드, 프로젝트 규칙(CLAUDE.md) 주입
- 검증 루프: typecheck → run → mutation(≥1 kill) → 최대 3회 재시도
- `ai-testgen.yml`: PR 라벨 `ai:generate-tests` 또는 수동 실행 → 대상 브랜치로 별도 PR
- 비용 가드: 대상 파일 수·토큰 상한, 일일 실행 횟수 제한

DoD
- sample-app REQ 5개에 대해 생성 테스트 채택률·mutation kill 수를 측정해 리포트
- LLM 없이(`none`) 실행해도 파이프라인이 깨지지 않음

결과(2026-12-12): 로컬 LLM(Ollama) 기반 `qa testgen`, `ai-testgen` 워크플로(러너 안 Ollama). Actions CPU + qwen2.5-coder:7b로 REQ-001 실측 6회 → 마지막 실행 채택(테스트 3개, 생성 테스트 mutation 6.2%, 제외 3개는 테스트 오류). 실측으로 찾은 문제 4건을 고침(docs/testgen.md §6). **후속**: 채택 최소 mutation 점수 설정, 설계 단계에서 케이스별 대상 파일 지정, 큰 모델 비교.

## Phase 7 — 운영 장애 기반 회귀 테스트
- `incidents/INC-YYYY-NNN.md` 템플릿, Issue Form(`.github/ISSUE_TEMPLATE/incident.yml`)
- 라벨 `incident` → 문서 초안 + 재현 테스트 초안 PR(Phase 6 엔진 재사용)
- 규칙: 수정 커밋 전 코드에서 테스트가 **실패**해야 함(가능할 때 `git stash`/이전 커밋으로 검증)
- Gate: `@INC-*` 테스트 삭제·skip 감지 → 실패

DoD: 샘플 장애 2건이 Issue → 회귀 테스트 → 수정 → 대시보드 표시까지 일관되게 흐름.

결과(2026-12-12): `packages/incidents`(문서 파서·lint·Issue 변환), `qa incident new|lint|test`, Issue Form + `incident.yml`(생성 작업과 쓰기 작업 분리), testgen 장애 모드(open → 실패해야 채택, ADR-017), impact always-run, 샘플 장애 INC-2026-001·002와 unit/E2E 회귀 테스트. 수정 전 코드에서의 실패 확인은 open 장애의 생성 단계에서 수행(`git stash` 방식 대신). **후속**: 대시보드 표시는 Phase 8, `incident.yml`은 main merge 후 실제 Issue로 검증.

## Phase 8 — QA 대시보드
- `apps/dashboard`(Nuxt 4, `nuxt generate`), `qa-data` 브랜치 JSON 읽기
- 화면: 개요(추세), 추적성, 변경 영향 이력, Mutation, Flaky, 장애 회귀, PR Gate 기록
- `dashboard.yml`: main merge·nightly 후 GitHub Pages 배포
- 대시보드 자체에도 Vitest·Playwright 테스트(dogfooding)

DoD: 모바일 화면에서 핵심 지표 확인 가능, Lighthouse 접근성 ≥ 90.

결과(2026-12-13): `apps/dashboard`(SPA, 직접 그린 SVG 차트 — ADR-018), `qa dashboard collect|publish`, core 스냅샷 스키마, `dashboard.yml`(qa-data 기록 + Pages 배포).
접근성은 Lighthouse 대신 같은 엔진(axe)으로 E2E에서 WCAG 2.1 A/AA 위반 0건을 검사(데스크톱 + 390px 다크 모드). 가로 넘침 없음도 검사.
**후속**: G6 기준선(main 라인 커버리지)을 `qa-data`에서 읽기, nightly 실행 기록, Flaky 이력 누적.

## Phase 9 — 재사용·안정화
- Reusable Workflow(`workflow_call`)로 다른 저장소에서 1줄 도입
- 패키지 npm 배포(또는 GitHub Packages), 템플릿 저장소 공개
- Flaky 관리: `--repeat-each`/`--retry` 기반 감지, 격리(quarantine) 목록
- Node 24 기준선 승격, Vitest 5·Nuxt 5 전환 재검토
- (선택) Unity Test Framework 결과 어댑터로 기존 게임 저장소 연결

결과 9a(2026-12-13, 배포·재사용): 사용자 결정으로 GitHub Packages, Unity 어댑터 제외. CLI 번들(`@peter3188/aqf`, 의존성 0, ADR-019), `release.yml`, 재사용 워크플로 `qa.yml` + 자체 테스트 `qa-selftest.yml`, `docs/adoption.md`.
남은 9b(안정화): nightly flaky 감지·격리 목록, Node 24 기준선 승격, Vitest 5·Nuxt 5 재검토, G6 기준선(qa-data), workspaces 없는 단일 패키지 지원.

## Phase 10 — 멀티 플랫폼 공통 기반

설계: `docs/multiplatform.md` (Android·iOS·Unity, 2026-12-13 결정)

- 결과 어댑터: JUnit XML, NUnit 3 XML → `TestRunResult`
- 커버리지 어댑터: JaCoCo XML, Cobertura XML → 라인 커버리지 맵
- mutation 어댑터: PIT XML → `MutationRun`
- `qa.config` `projects`: 플랫폼, 실행 명령(`{tests}` 자리표시자), 리포트 위치·형식, `sourceRoots`. 실행기가 고정 명령 대신 이 설정을 사용
- 추적성 대체 표기 `REQ_001_AC1`·`INC_2026_001`, NUnit Category·Maestro tags → 태그, 추적성 리포트에 플랫폼 열 추가
- 변경 영향 분석에 모듈 그래프 인터페이스 추가 (구현은 플랫폼별 Phase에서)

DoD: 각 형식의 실제 도구 출력 샘플(픽스처)로 어댑터를 검증하고, 수동 선언한 가짜 프로젝트로 Gate·추적성·대시보드가 동작함.

결과(2026-12-13): 10a 어댑터(#18), 10b `qa.config` `projects`(실행 명령·리포트 선언 → gate·trace·dashboard 자동 반영, `<platform>/<tool>` 표시, G5가 Kotlin·Java·Swift·C# 소스도 검사). 모듈 단위 영향 분석은 각 플랫폼 Phase에서 구현.

## Phase 11 — Android

- `apps/sample-android`: Kotlin, 화면 1개, REQ-001 수량 규칙
- 테스트 구성: JUnit(JVM) + JaCoCo, Maestro E2E(에뮬레이터), PIT mutation
- 모듈 그래프: Gradle `settings.gradle(.kts)` / `project(":x")`
- CI: `ci.yml`의 `android` 잡 (ubuntu + android-emulator-runner, 영향받을 때만) — 별도 워크플로가 아닌 이유는 `docs/multiplatform.md` §4.4

DoD: Android PR에서 G2·G3·G5·G7·추적성(플랫폼 열 Android)이 동작하고, 대시보드에 Android 결과가 표시됨.

진행 (11a, 2026-12-13): 샘플 앱(`:core` JUnit 5·JaCoCo·PIT, `:app` + Maestro 5개 흐름), `qa.config` 선언,
`qa run --platform`·`--dry-run`, 선언 프로젝트 변경이 npm 전체 실행을 일으키지 않도록 영향 분석 보정, `ci.yml`의 `android` 잡
(에뮬레이터 E2E는 enforce 선택일 때만).

결과 (11b, 2026-12-13):
- 빌드·CI: Gradle wrapper(9.9.1, `bootstrap-lockfile.yml`이 생성), `wrapper-validation`, 에뮬레이터 단계 composite action(`.github/actions/android-e2e`), `nightly.yml`의 Android 전체 실행
- 모듈 단위 선택: `settings.gradle(.kts)`의 `include`와 `project(":x")`·`projects.x` 의존을 정적 파싱(`packages/impact/src/gradle.ts`, core `ModuleGraphReader`).
  `qa.config` `projects[].modules`(`tasks`로 `{modules}` 확장, `triggers`로 E2E 등 조건 실행). 테스트만 바뀐 모듈은 의존 모듈로 전파하지 않음.
  빌드 설정·모듈 밖 파일·해석 실패는 프로젝트 전체 실행(fail-safe). 문서(`impact.ignore`)만 바뀌면 실행하지 않음.

nightly Android 결과의 flaky 비교: `qa flaky`가 JUnit·NUnit·선언 프로젝트 리포트(`--junit`·`--nunit`·`--declared`)를 받고, nightly 플랫폼 잡(Android·iOS·React Native)이 단위 테스트를 3번 돌려 비교에 넣는다(E2E는 1회).

## Phase 12 — iOS

- `apps/sample-ios`: SwiftPM 로직 + SwiftUI 화면 1개, REQ-001
- 테스트 구성: Swift Testing·XCTest, XCUITest 또는 Maestro
- 결과 변환: `xcresultparser`로 JUnit·Cobertura 생성
- mutation: Muter는 선택 기능(기본 꺼짐), G7 "해당 없음"
- 모듈 그래프: SwiftPM 타깃
- CI: `ios.yml` (macos-latest, 영향받을 때만)

DoD: Android와 같음 (mutation 제외).

구현 (2026-12-13):
- `CartCore` 패키지 + Swift Testing(`@Test("[REQ-001:ACn] …")`, 함수 이름 `REQ_001_ACn_…`) → `swift test --xunit-output` JUnit XML, `llvm-cov export` lcov. **xcresultparser는 쓰지 않음**: SwiftPM 패키지 테스트는 시뮬레이터 없이 JUnit·커버리지를 직접 내므로 추가 도구 불필요(`docs/multiplatform.md` §3).
- SwiftUI 앱(`App/project.yml`, XcodeGen으로 CI에서 생성) + Maestro 흐름 5개, iOS 시뮬레이터
- mutation 없음(Muter 미도입) → G7 "해당 없음"
- SwiftPM 타깃 그래프 정적 파싱(`packages/impact/src/swiftpm.ts`), `modules.graph: 'swiftpm'`
- CI: 별도 `ios.yml` 대신 `ci.yml`의 `ios` 잡(`docs/multiplatform.md` §4.4), nightly 전체 실행, `.github/actions/ios-e2e` 공용

## Phase 13 — Unity

> **보류 (2026-12-14, 사용자 결정)**: Unity 계정이 없어 GameCI 라이선스를 활성화할 수 없다. 재개 조건: Unity Personal 계정 생성 → 라이선스 활성화 → GitHub Secrets 3개(`UNITY_LICENSE`, `UNITY_EMAIL`, `UNITY_PASSWORD`) 등록. 그 전까지 아래 계획은 유지만 하고, Phase 14를 먼저 진행한다. 결과 어댑터(NUnit 3·Cobertura→lcov)는 Phase 10에서 이미 준비되어 있어 재개 시 샘플·CI만 추가하면 된다.

- `apps/sample-unity`: Unity 6 LTS 최소 프로젝트, 인벤토리 수량(REQ-001)
- 테스트 구성: EditMode·PlayMode(NUnit 3), Code Coverage 패키지의 LCOV
- mutation: 실용 도구 없음 → G7 "해당 없음"
- 모듈 그래프: asmdef
- CI: `unity.yml` (GameCI `unity-test-runner@v4`)
- **사용자 작업**: Unity Personal Secrets 3개 등록 (`UNITY_LICENSE`, `UNITY_EMAIL`, `UNITY_PASSWORD`)

DoD: Unity PR에서 Gate·추적성이 동작하고, REQ-001이 웹·Android·iOS·Unity 4개 플랫폼에서 추적됨.

## Phase 14 — Electron · React Native

- `apps/sample-electron`: Vitest + Playwright `_electron`(xvfb) + Stryker
- `apps/sample-react-native`(Expo): Jest(`jest-junit`) + Stryker jest-runner + Maestro(Phase 11·12 인프라)
- 변경 영향 분석: RN 플랫폼 확장자, Babel 별칭, Expo Router 라우트

진행 (14a, 2026-12-14): `apps/sample-electron`(Electron 45). npm workspace라 별도 프로젝트 선언·CI 잡 없이 기존 unit·e2e·mutation 잡과 변경 영향 분석이 그대로 적용된다. 규칙(`src/quantity.ts`)은 Vitest·Stryker, 창 UI는 Playwright `_electron`(Linux CI는 `xvfb-run`, `--no-sandbox`). 커버리지는 규칙 파일만 측정(UI는 E2E, 모바일 샘플과 같은 원칙).

진행 (14b, 2026-12-14): `apps/sample-react-native`(Expo SDK 58). 자체 lockfile을 가진 **선언 프로젝트**(`qa.config projects`, platform `react-native`)로 두어 React Native 의존성이 다른 잡의 `npm ci`에 들어가지 않게 했다(루트 workspaces를 `apps/*`에서 명시 목록으로 변경). 규칙은 Vitest(JUnit·lcov)·Stryker(선언 프로젝트용 `stryker` mutation 형식 추가), CI는 `react-native` 잡(영향받을 때만). Jest + `jest-junit` 대신 Vitest를 쓴 이유: `jest-junit`의 마지막 릴리스가 6개월 규칙을 넘고, 규칙 파일은 순수 TS라 Vitest로 충분하다. 화면은 14c(Maestro, Android 에뮬레이터)에서 검증한다.

진행 (14c, 2026-12-14): React Native 화면 E2E. `scripts/build-android.sh`가 `expo prebuild --platform android`로 네이티브 프로젝트를 CI에서 생성하고(`android/`는 커밋하지 않음) `assembleRelease`로 JS 번들을 내장한 APK를 만든다 — EAS·Metro 서버 불필요, 생성된 템플릿이 release를 debug 키로 서명하므로 에뮬레이터 설치에 충분, ABI는 `x86_64`만. Maestro 흐름 5개(`[REQ-001:ACn]`)는 `.github/actions/android-e2e`(project·platform·build·apk 입력 추가, Android 기본값 유지)로 돈다. CI는 `react-native` 잡에서 enforce 선택일 때만, nightly는 전체 실행. 첫 CI: APK 빌드 약 5분 30초, Maestro 5/5 통과(49초).

DoD: 두 샘플이 REQ-001을 구현하고, 추적성 매트릭스에 웹·Android·iOS·Electron·React Native가 모두 표시됨(Unity는 Phase 13 보류로 제외). — **충족** (14c로 React Native 화면 테스트까지 표시)

후속(Phase 15 후보): 언어별 AI 테스트 생성 프로필(Kotlin·Swift·C#), Apartment_survival 저장소에 재사용 워크플로 도입.

## 트랙 B — Autonomous Black-box QA

설계·ADR은 `docs/blackbox-qa.md`. 각 Phase는 이전 Phase의 평가 지표(§10)가 나빠지지 않아야 완료로 본다.

### 트랙 A와 독립성

| 트랙 B가 바꾸는 곳 | 트랙 A와 겹치는가 |
|---|---|
| `packages/core/src/blackbox.ts`(새 파일), `index.ts` export 한 줄 | 새 파일만 추가. 기존 스키마는 바꾸지 않음(대시보드 스냅샷의 `blackbox`는 선택 필드) |
| `packages/browser`·`explore`·`oracle`(신규), `apps/sample-shop`(신규), `evals/`, `specs/`, `charters/` | 겹치지 않음 |
| `packages/cli`: `explore` 명령 파일 추가, `cli.ts`에 분기 추가 | `cli.ts` 한 곳만 공유 → 충돌 시 단순 병합 |
| `qa.config` `blackbox` 섹션(core 스키마 추가) | `projects`와 별도 키 |
| `.github/workflows/explore.yml`(신규) | `ci.yml`은 B6의 G11 연동 PR에서만 변경 |

### B1 — 브라우저 기반·안전

- core: `Observation`, `BrowserAction`, `ExplorationRun`, `Finding`, `Verdict`, `BlackboxConfig` 스키마, `BrowserDriver`·`Oracle`·`ExplorationStore` 인터페이스
- `packages/browser`: Playwright in-process 어댑터(aria 스냅샷 → 요소 ref, ref → `getByRole` 로케이터), 네트워크 가드(허용 호스트·읽기 전용 모드), 비밀값 참조 입력·마스킹
- `packages/explore`: 상태 추상화·행동 서명·중복 제거, 결정적 정책, 예산(단계·시간), 저널·체크포인트
- `packages/oracle`: 일반 오라클(5xx·예외·콘솔·`NaN` 노출·axe)
- `qa explore run --env <name>` (결정적 정책만)

구현 메모 (2026-12-13):
- 재실행(Replayer)은 B3라서 B1의 결함 후보는 모두 `suspected`다(ADR-025: 확정은 재현 필요).
- console error·행동 시간 초과는 잡음이 많아 비결정적 오라클로 두었다(단독으로 확정 불가). axe 접근성 오라클은 의존성 검토 후 별도 PR.
- 비밀값을 입력한 실행은 Playwright trace를 저장하지 않는다(trace가 입력값을 기록함). 링크는 `/url`을 함께 읽어 다른 호스트 링크는 누르지 않고 `foreign-link`로 미검증 기록.
- `qa explore` 의 Playwright는 배포 CLI 번들에 넣지 않고 실행 시 불러온다(도입 저장소가 `@playwright/test` 설치).

DoD: `sample-app`을 대상으로 탐색이 끝까지 돌고 상태 그래프·저널이 남는다. 단위 테스트로 증명: production·거부 호스트에서 시작 거부, 읽기 전용 환경에서 POST 차단, 허용 목록 밖 리디렉션 시 중단, 비밀값이 저널·리포트에 없음, 같은 행동 서명 반복 없음.

### B2 — 평가 샘플

- `apps/sample-shop`(Nuxt 4 + Nitro + 메모리 DB, 초기화 API), 기능 5영역(`docs/blackbox-qa.md` §10.1)과 REQ 문서
- `evals/blackbox/faults.yaml` 결함 20개(기대 판정 포함), `SHOP_FAULTS` 활성화, 대조군
- `qa explore eval`: 탐지율·확정 정확도·오탐률·재현율·판정 정확도·비용 → `eval.json`(core 스키마)

DoD: 결정적 정책 기준선 지표가 3회 반복 평균·범위로 나온다. 결함을 하나도 켜지 않은 빌드에서 sample-shop 자체의 Vitest·Playwright가 통과한다.

결과 (B2, 2026-12-13, `explore.yml`, 결정적 정책·실행당 150단계·3회 반복·대조군 포함 63회):

| 지표 | 값 |
|---|---|
| 탐지율 (실행 기준 / 평가 전용 결함) | 15% / 0% — 탐지: F01(5xx)·F03(`NaN` 노출)·F19(간헐) |
| 대조군 실행당 발견 | 0 (확정·의심·기획 확인 모두) |
| 결함 실행의 매칭 안 된 발견 | 0% |
| 재탐지율 (반복 간) | 100% |
| 판정 정확도 | 33% (B1에는 Replayer가 없어 확정이 나올 수 없음 → B3) |
| 비용 | 9,450단계 · 1,960초 · LLM 0 |

- 검증·로직·상태·권한 결함(F08–F18)은 일반 오라클만으로는 잡히지 않는다. B3의 명세·일관성 오라클과 설계 기법 후보가 이 부분을 맡는다.
- 평가 중 고친 결함: 클라이언트 렌더링 중에 관찰해 사라진 요소를 누르던 문제(대조군 실행당 의심 4.3건 → 0). 관찰은 aria 스냅샷이 두 번 연속 같을 때 하고, 대상이 사라진 시간 초과(`matches=0`)는 오라클이 결함으로 보지 않는다.

### B3 — 명세 기반 테스트

- `design` 모드: REQ → 설계표(`design.md`) → 행마다 목표 지향 실행
- 후보 생성: 동등분할·경계값(결정적)·결정표(pairwise)·상태전이(0/1-switch)
- 명세 오라클(기대 검사 `textVisible`·`valueEquals`·`noChange` 등)·일관성 오라클, 판정 5종
- Replayer(결정적 재실행)와 재현 절차 최소화, `findings.json`·`report.md`

DoD: 경계값·검증 누락·상태 변경 결함이 `confirmed`로, 대조군에서 `confirmed` 0. 재현율 ≥ 95%.

결과 (B3, 2026-12-14, `explore.yml`, 결정적 정책·3회 반복·대조군 포함 63회):

| 지표 | B2 | B3 |
|---|---|---|
| 탐지율 (실행 / 평가 전용) | 15% / 0% | **80% / 100%** |
| 확정 정확도 | — | 96% |
| 대조군 실행당 발견 | 0 | **0** (확정·의심·기획 확인) |
| 결함 실행의 매칭 안 된 발견 | 0% | 9% |
| 재현율 (재실행) | — | 80% — 확정 결함은 정의상 100%, 나머지는 간헐(F19)·의심 결함 |
| 판정 정확도 | 33% | **100%** |
| 비용 | 1,960초 | 18,074초 (8 shard 병렬, 행마다 브라우저·데이터 초기화) · LLM 0 |

- DoD: 경계값·검증·상태·로직·권한 결함이 `confirmed`, 대조군 `confirmed` 0 — 충족. 재현율 ≥ 95% — **미충족**(80%). 지표가 의심 결함까지 분모에 넣기 때문이며, 정의를 "확정+의심"으로 둘지 "보고한 확정"으로 둘지 B4 전에 정한다.
- 미탐지: F02(처리되지 않은 예외)·F04(끊긴 링크)·F05(원시값 노출)는 탐색 경로에 해당 화면이 걸리지 않음(B4 탐색 정책 대상). F16(결제 두 번 → 주문 2건)은 `clickTwice`가 첫 클릭 뒤 버튼이 비활성화되기 전에 두 번째 요청을 보내지 못하는 것으로 보이며 후속 확인 필요.
- 평가 중 고친 결함: (1) 이름에 `#`이 있으면 Playwright가 aria 줄을 YAML 따옴표로 감싸(`- 'link "주문 #4"':`) 파서가 링크를 놓침 → 대조군 실행당 확정 2건의 원인 (2) 클라이언트 fetch가 끝나기 전에 다음 단계 진행 → 조용한 네트워크 대기 (3) 실패한 기대 검사는 3초 동안 새 관찰로 다시 확인(Playwright의 자동 대기 `expect`와 같은 방식).

### B4 — LLM 탐색

- LLM 정책(후보 id 선택 스키마), 판단 오라클(단독으로는 `suspected`까지), `LlmProvider` 사용량 확장(`completeWithUsage`)
- `explore` 모드: SBTM 차터, 투어 휴리스틱, 오류 추정 카탈로그(+INC 근본 원인)
- 토큰·호출 예산, 소진 시 결정적 정책 전환, `resume`·`stop`

LLM은 로컬 모델만 사용(`docs/blackbox-qa.md` §14.1). 품질·속도가 기준에 못 미치면 Claude Code·Codex CLI 어댑터를 별도 PR로 검토한다.

DoD: 같은 예산에서 LLM 정책과 결정적 기준선의 지표를 비교해 기록한다. LLM 정책이 기준선보다 탐지율이 높을 때만 기본값으로 둔다. 간헐 결함은 `suspected`, 명세 공백은 `spec-question`으로 분류된다.

결과 (B4, 2026-12-15, `explore.yml` 같은 커밋·같은 예산(실행당 150단계, 시나리오당 1회, 대조군 포함 21회)):

| 지표 | 결정적 정책 | LLM 정책 (`qwen3.5:2b`, CPU) |
|---|---|---|
| 탐지율 (실행 / 평가 전용) | 80% / 100% | **85%** / 100% |
| 확정 정확도 | 96% | 96% |
| 대조군 실행당 발견 | 0 | 0 |
| 결함 실행의 매칭 안 된 발견 | 11% | 10% |
| 재현율 (재실행) | 73% | 65% |
| 판정 정확도 | **100%** | 88% |
| 비용 | 5,978초 · LLM 0 | 15,914초(2.7배) · LLM 1,048회 · 토큰 142만 |

- LLM 정책은 결정적 정책이 못 찾은 F02(상품 2 상세의 처리되지 않은 예외)를 찾았다. 대신 F01·F02를 `confirmed`가 아닌 `suspected`로 남겼다: LLM이 만든 긴 경로에서 결함 직전 20단계만 재현 절차로 저장되고, 재실행은 시작 화면에서 그 20단계만 다시 하므로 같은 상태(장바구니 내용 등)에 도달하지 못했다 → 재현율·판정 정확도 하락. 후속: 재현 절차를 첫 단계부터 저장하고 최소화로 줄이기.
- F04(바닥글 링크)·F05(장바구니의 음료 이름)는 두 정책 모두 놓쳤다. F16은 UI로 도달할 수 없는 결함이다(`docs/blackbox-qa.md` §10.6).
- **기본값은 결정적 정책 유지**(DoD: LLM이 기준선을 앞설 때만 기본값). 탐지율은 +5%p지만 판정 정확도 −12%p, 재현율 −8%p, 시간 2.7배.
- §14.1 전환 검토 조건: 품질 — LLM이 기준선을 분명히 앞서지 못함, 속도 — 평가 1회(8 shard 병렬)가 약 70분으로 nightly 시간 상자(30분)를 넘음 → **두 조건 모두 해당**. Claude Code·Codex CLI 어댑터 검토 여부는 사용자 결정.

### B5 — 회귀 전환

- `qa explore promote`: 재확인 → INC 초안 → Playwright 회귀 스펙(`@INC-…`, 템플릿 생성, 실패 시에만 testgen 루프) / `--issue` / `--question`
- 판정 → `TestRunResult` 내보내기 → 추적성 매트릭스에 `explore` 결과 표시

DoD: 주입 결함 1개를 탐지 → INC → 회귀 스펙 → (open이면 실패, 수정 후 통과) → G3 보호까지 한 번에 확인한다.

구현 메모 (B5, #37):
- 판정 → `TestRunResult`(`results.json`, `qa trace --results`)는 B3에서 이미 들어왔다.
- `qa explore promote`: 확정 결함만, LLM 없는 재실행으로 재확인 후 INC 초안 + 회귀 스펙(템플릿). `--issue`는 incident Issue Form 본문, `--question`은 기획 확인 Issue 본문.
- 회귀 스펙은 design 행에서만 만든다. 탐색 결함은 `--issue` → incident 워크플로. testgen 보정 루프는 쓰지 않았다(템플릿이 모든 기대 검사 종류를 지원).
- DoD 증거: `explore.yml` `job=promote-demo` (F08 ON → 스펙 assertion 실패, OFF → 통과). G3 보호는 기존 장치 그대로이며, 데모 INC는 커밋하지 않는다.

### B6 — 운영 연동

- `explore.yml`(수동 + nightly, sample-shop 평가), 대시보드 "블랙박스" 섹션(결함·평가 추세)
- `playwright-mcp` 어댑터(재현 확인은 in-process로)
- G11(확정 결함 0)·G12(승격 대기 결함) **warn** — 별도 PR, `docs/qa-strategy.md` 갱신과 함께
- (사용자 결정 후) 스테이징 대상 연결, GitHub Environment 보호 규칙

DoD: nightly 평가가 2주 연속 `docs/blackbox-qa.md` §10.4 기준을 만족한다.

진행 (B6, 2026-12-20):

- **평가 기록**: `explore.yml`이 결정적 정책을 매일 03:17(KST) main에서 실행하고, 합친 `eval.json`을 `qa dashboard publish --eval`로 `qa-data`의 `index.json` `blackbox`에 남긴다. 정책별 최대 200회. LLM 정책(약 70분)은 수동 실행이며, main에서 돌리면 함께 기록된다.
- **대시보드**: "블랙박스" 섹션. 정책별 최근 평가(탐지율·확정 정확도·대조군 확정·재현율·판정 정확도·발견 수·비용), 놓친 결함, 추세 3종. explore 실행이 끝나면 `dashboard.yml`이 다시 배포한다.
- **G11·G12(warn)**: 별도 PR(`docs/qa-strategy.md` 함께).
- **보류 — `playwright-mcp` 어댑터**: 재현 확인(ADR-025)과 안전 차단(ADR-026)은 in-process 드라이버가 맡아야 해서, MCP 어댑터는 탐색 중 행동만 바꾼다. 지금 필요한 사용자가 없고 CLI 번들에서 빼는 구성이 커서 후속으로 둔다. 시작 조건: MCP 호스트 안에서 탐색하려는 요구가 생길 때.
- **보류 — 스테이징 대상**: 사용자 결정 대기(`docs/blackbox-qa.md` §14.2).
- DoD는 nightly 기록이 쌓인 뒤 판정한다(2주).
- **외부 대상·커버리지 실험** (2026-12-22~25): `explore-target.yml`로 다른 저장소 웹앱 검증(첫 적용: 돌잔치 웹게임, 12행 통과). `evals/coverage-lab`으로 처음 보는 기획서에서 도입 절차 전체를 검증(결함 10/10 검출, 원본 오탐 0, `docs/blackbox-qa.md` §10.7). 남은 공백: 자유 탐색 전 로그인(`accounts`)이 구현되지 않음.

## 리스크와 대응

| 리스크 | 영향 | 대응 |
|---|---|---|
| Nuxt auto-import로 영향 분석 누락 | 회귀 놓침 | 폴백 규칙 + nightly 전체 실행으로 누락률 측정 |
| AI 생성 테스트 품질 편차 | 의미 없는 테스트 증가 | mutation kill 조건, 사람 리뷰 필수 |
| LLM 비용 | 예산 초과 | 기본은 수동 트리거, 상한 설정, 로컬 모델 옵션 |
| 도구 메이저 업그레이드 분기(Vitest 5, Nuxt 5) | 호환성 깨짐 | 버전 고정 + Renovate 그룹 PR + 매트릭스 검증 |
| CI 시간 증가 | 피드백 지연 | 영향 기반 선택, shard, 캐시, mutation incremental |
| 블랙박스 에이전트 오탐·운영 데이터 변경 | 신뢰 하락·사고 | 확정은 결정적 재현만, 환경 허용 목록·요청 차단 (`docs/blackbox-qa.md` §9, §13) |
