# 개발 로드맵 — AI-QA Framework

> 상태: 초안 v0.1 (2026-12-12) · 기간은 1인 기준 추정치

## 한눈에 보기

| Phase | 이름 | 핵심 산출물 | 추정 | 의존 |
|---|---|---|---|---|
| 0 | 분석·설계 (이번 PR) | CLAUDE.md, architecture / roadmap / qa-strategy | 완료 | — |
| 1 | 기반 구축 | 모노레포, sample-app, Vitest·Playwright, 기본 CI | 1주 | 0 |
| 2 | 요구사항·추적성 | REQ 형식, 파서, 추적성 매트릭스 | 1주 | 1 |
| 3 | 변경 영향 분석 | `qa impact` L1~L3, 선택 실행 | 1.5주 | 1 |
| 4 | 결과 정규화 + Quality Gate v1 | CTRF 정규화, diff coverage, PR 코멘트 | 1주 | 1, 3 |
| 5 | Mutation Testing | Stryker incremental, Gate v2 | 1주 | 4 |
| 6 | AI 테스트 생성 | `qa testgen`, 생성→검증 루프, AI 워크플로 | 2주 | 2, 5 |
| 7 | 장애 기반 회귀 | INC 형식, Issue→PR 자동화, 보호 규칙 | 1주 | 4, 6 |
| 8 | QA 대시보드 | Nuxt SSG 대시보드, `qa-data` 이력 | 1.5주 | 4 |
| 9 | 재사용·안정화 | 템플릿 저장소, Reusable Workflow, npm 배포, Flaky 관리 | 1.5주 | 전부 |

총 약 12주. Phase 3·8은 Phase 4 이후 병렬 진행 가능.

---

## Phase 0 — 분석·설계 (현재)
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
(에뮬레이터 E2E는 enforce 선택일 때만). 남은 것(11b): Gradle 모듈 그래프, Gradle wrapper, nightly에 Android 전체 실행.

## Phase 12 — iOS

- `apps/sample-ios`: SwiftPM 로직 + SwiftUI 화면 1개, REQ-001
- 테스트 구성: Swift Testing·XCTest, XCUITest 또는 Maestro
- 결과 변환: `xcresultparser`로 JUnit·Cobertura 생성
- mutation: Muter는 선택 기능(기본 꺼짐), G7 "해당 없음"
- 모듈 그래프: SwiftPM 타깃
- CI: `ios.yml` (macos-latest, 영향받을 때만)

DoD: Android와 같음 (mutation 제외).

## Phase 13 — Unity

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

DoD: 두 샘플이 REQ-001을 구현하고, 추적성 매트릭스에 웹·Android·iOS·Unity·Electron·React Native가 모두 표시됨.

후속(Phase 15 후보): 언어별 AI 테스트 생성 프로필(Kotlin·Swift·C#), Apartment_survival 저장소에 재사용 워크플로 도입.

## 리스크와 대응

| 리스크 | 영향 | 대응 |
|---|---|---|
| Nuxt auto-import로 영향 분석 누락 | 회귀 놓침 | 폴백 규칙 + nightly 전체 실행으로 누락률 측정 |
| AI 생성 테스트 품질 편차 | 의미 없는 테스트 증가 | mutation kill 조건, 사람 리뷰 필수 |
| LLM 비용 | 예산 초과 | 기본은 수동 트리거, 상한 설정, 로컬 모델 옵션 |
| 도구 메이저 업그레이드 분기(Vitest 5, Nuxt 5) | 호환성 깨짐 | 버전 고정 + Renovate 그룹 PR + 매트릭스 검증 |
| CI 시간 증가 | 피드백 지연 | 영향 기반 선택, shard, 캐시, mutation incremental |
