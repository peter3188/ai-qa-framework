# CLAUDE.md — AI-QA Framework

이 파일은 Claude(및 다른 AI 코딩 에이전트)가 이 저장소에서 작업할 때 따라야 할 규칙이다.
사람 기여자에게도 동일하게 적용된다.

## 1. 프로젝트 한 줄 요약

요구사항 → 테스트 설계 → AI 테스트 생성 → 변경 영향 기반 실행 → Mutation Testing → Quality Gate →
운영 장애 회귀 테스트 → QA 대시보드를 하나의 파이프라인으로 묶는 **재사용 가능한 QA 자동화 프레임워크**.

상세 문서:

- 아키텍처: `docs/architecture.md`
- 로드맵: `docs/roadmap.md`
- QA 전략 / CI·CD / Quality Gate: `docs/qa-strategy.md`
- 멀티 플랫폼(트랙 A): `docs/multiplatform.md` · Autonomous Black-box QA(트랙 B): `docs/blackbox-qa.md`

## 2. 저장소 상태

- 진행 상태의 기준은 `docs/roadmap.md` "한눈에 보기" 표다. 2026-12-25 기준:
  - 완료: Phase 0–10(요구사항·추적성, 변경 영향 분석, Quality Gate G0–G10, mutation, 로컬 LLM testgen, 장애 회귀, 대시보드, CLI v0.1.0·`qa.yml`, 위험도 기반 자동 머지, 멀티 플랫폼 어댑터), 트랙 A Phase 11(Android)·12(iOS)·14(Electron·React Native), 트랙 B B0–B3, B4(로컬 LLM 탐색 정책, 기본은 결정적), B5(결함 → 장애 초안·회귀 스펙)
  - 구현 완료·DoD 대기: 트랙 B B6(nightly 평가 기록·대시보드 블랙박스 섹션·G11/G12 warn, 외부 저장소 대상 `explore-target`). DoD는 nightly 2주(2027-01-03 무렵)
  - 보류: Phase 13 Unity(Unity 계정·Secrets 없음, 재개 조건은 roadmap), B6의 `playwright-mcp` 어댑터
- 기존 Unity 게임 저장소(`Apartment_survival`)와는 분리되어 있다(`docs/architecture.md` §1.3 결정 A).
  그 저장소의 파일은 이 프레임워크 작업에서 수정하지 않는다.

## 3. 기술 스택 (기준선)

| 영역 | 선택 | 비고 |
|---|---|---|
| Runtime | Node.js 24 LTS 기준(`>=24.15`), 22 LTS(`>=22.21`) 병행 지원 | 22는 2027-04-30 EOL까지 CI unit 매트릭스로 검증. 근거 ADR-020 |
| 패키지 매니저 | npm (workspaces) | `npm ci`만 CI에서 사용. lockfile 필수 커밋 |
| Framework | Nuxt 4.x + Vue 3 | Nuxt 3은 2026-07-31 EOL. 근거는 `docs/architecture.md` ADR-001 |
| Language | TypeScript (strict) | `any` 금지(불가피하면 주석으로 사유) |
| Unit/Component | Vitest 4.x + @nuxt/test-utils 4.x | Vitest 5는 생태계 호환 확인 후 전환 |
| E2E | Playwright `@playwright/test` 1.65.x | |
| Mutation | StrykerJS 10.x + vitest-runner | incremental 모드 |
| CI | GitHub Actions | |

버전은 **고정 범위(`~`)** 로 관리하고, 업그레이드는 Renovate PR로만 한다.

## 4. 디렉터리 규칙 (Phase 1 이후)

```
apps/sample-app   # 프레임워크 검증용 Nuxt 앱(SUT). 실제 서비스 기능 X
apps/dashboard    # QA 대시보드 (Nuxt, 정적 생성)
apps/sample-android | sample-ios   # Phase 11–12 플랫폼별 검증 앱 (docs/multiplatform.md). sample-unity(Phase 13)는 보류
apps/sample-electron   # Phase 14a, npm workspace (Vitest·Playwright _electron·Stryker)
apps/sample-react-native   # Phase 14b, Expo. 자체 lockfile을 가진 선언 프로젝트(qa.config projects), npm workspace 아님
apps/sample-shop  # (트랙 B2) 결함 주입 블랙박스 평가용 SUT. 결함은 evals/blackbox/faults.yaml, 기본은 모두 꺼짐
packages/browser · explore · oracle   # (트랙 B1) 블랙박스 QA. 서로 import 금지, 조립은 cli
evals/blackbox     # (트랙 B2) 결함 카탈로그·라벨
evals/coverage-lab # 처음 보는 기획서 → 앱 → REQ → 결함 10개 커버리지 실험 (coverage-lab.yml, docs/blackbox-qa.md §10.7)
charters/          # (트랙 B4) SBTM 탐색 차터 (--charter). specs/(기획서)는 예정
packages/*        # core, requirements, impact, testgen, runner, gate, incidents, cli
                  # 루트 package.json `workspaces`: packages/*는 자동, apps는 명시 목록이다 — 새 npm 앱은 이 목록에 추가한다
requirements/     # REQ-xxx.md
incidents/        # INC-YYYY-NNN.md
.github/workflows # CI 정의
docs/             # 설계 문서, ADR
```

## 5. 작업 규칙

### Git

- `main`에 직접 push 금지. 항상 `feature/*`, `fix/*`, `docs/*`, `chore/*` 브랜치 → PR. 머지는 PR로만 하며, 위험도 낮음은 `auto-merge.yml`이 CI 통과 후 처리한다.
- 커밋 메시지: Conventional Commits (`feat(impact): ...`, `test(gate): ...`, `docs: ...`).
- 한 PR = 한 목적. 리팩터링과 기능 변경을 섞지 않는다.

### 코드

- 새 의존성 추가 전 확인: (1) 오픈소스/무료인가 (2) 최근 6개월 내 릴리스가 있는가 (3) Node 22·24와 호환되는가.
  결과를 PR 본문에 적는다. 유료 SaaS 의존성은 금지(선택적 어댑터로만 허용).
- 패키지 간 의존 방향: `cli → (gate, runner, impact, testgen, incidents, requirements, browser, explore, oracle) → core`. 역방향·기능 패키지 간 import 금지.
- 외부 도구(git, vitest, playwright, stryker, LLM, gradle, xcodebuild, Unity)는 반드시 `core`의 인터페이스 뒤에 숨긴다 → 교체·모킹 가능해야 함.
- 새 플랫폼은 판정 로직(gate·trace)을 바꾸지 않고 **결과 어댑터 + `qa.config` 프로젝트 선언**으로 추가한다 (`docs/multiplatform.md`).
- 모든 리포트는 `packages/core`의 스키마(zod)로 검증한 뒤 저장한다.

### 테스트

- 모든 `packages/*` 변경은 단위 테스트를 동반한다. 버그 수정은 실패하는 테스트를 먼저 쓴다.
- 요구사항을 구현한 테스트는 **수용 기준(AC)까지** 참조한다: Vitest `it('[REQ-012:AC1] ...')`, Playwright `{ tag: ['@REQ-012:AC1'] }`.
  AC 없이 `[REQ-012]`만 쓰면 AC 커버리지에 잡히지 않는다. 형식은 `requirements/README.md`.
- 장애 회귀 테스트는 `@INC-2026-001` 태그를 달고, **삭제·skip 금지**(Quality Gate가 검사).
- `test.only`, `.skip` 커밋 금지(사유 주석 + 이슈 링크가 있는 `skip`만 허용). flaky 테스트는 skip 대신 `qa.config`의 `flaky.quarantine`(이슈 링크·기한 필수, `docs/qa-strategy.md` §5.3).
- 테스트는 시간·랜덤·네트워크에 의존하지 않는다(`vi.useFakeTimers`, 시드 고정, MSW/route mock).

### AI가 테스트를 생성할 때

1. 요구사항 문서와 대상 소스를 읽고 **테스트 설계(동등분할·경계값·결정표·상태전이)를 먼저 표로 출력**한다.
2. 그 다음 테스트 코드를 생성한다. 구현을 보고 기대값을 역산하지 않는다 — 기대값은 요구사항에서 가져온다.
3. 생성 테스트는 `typecheck → 실행 → (변경 파일) mutation` 을 통과해야 PR에 포함된다.
4. 머지는 위험도 기준을 따른다(`docs/qa-strategy.md` §5.4): 낮음은 CI 통과 시 자동 머지, 높음(판정 규칙·워크플로·보안·의존성·테스트 삭제·대규모·호환성 깨짐)은 사람 확인. AI 생성 테스트 PR에는 `ai-generated` 라벨.

## 6. 자주 쓰는 명령

```bash
npm ci
npm run lint && npm run typecheck
npm run test:unit            # vitest run
npm run test:e2e             # playwright test
npm run req:lint             # 요구사항 문서 형식 검사
npm run qa -- trace --vitest <report> --playwright <report>   # 추적성 매트릭스
npm run test:mutation        # 모든 워크스페이스 Stryker 전체 실행 (느림)
npm run qa -- run mutation --scope changed   # PR에서 바뀐 파일만 mutation
npm run qa -- impact --base origin/main   # 변경 영향 분석 → reports/impact/impact.json
npm run qa -- impact verify --vitest <report> --playwright <report>   # 선택 누락 검증
npm run qa -- run unit --mode enforce     # 영향 받은 테스트만 실행
npm run qa -- testgen --req REQ-001          # 로컬 LLM(Ollama)으로 테스트 생성 (docs/testgen.md)
npm run incident:lint                        # 장애 문서 검사 (resolved인데 회귀 테스트 없으면 실패)
npm run qa -- incident new --issue issue.json   # gh issue view --json number,title,body,url 결과 → INC 초안
npm run qa -- incident test --id INC-2026-001   # 장애 회귀 테스트 생성 (open: 실패해야 채택)
npm run dev --workspace @aqf/dashboard        # QA 대시보드 (데이터: apps/dashboard/README.md)
npm run qa -- dashboard collect --gate reports/gate/gate.json   # 실행 스냅샷 → reports/dashboard/snapshot.json
npm run qa -- risk --base origin/main --head HEAD   # PR 위험도 (낮음: 자동 머지 / 높음: 사람 확인)
npm run qa -- flaky --vitest run1/vitest.json --vitest run2/vitest.json   # 반복 실행 비교 → flaky 목록 (격리: qa.config flaky.quarantine)
npm run qa -- flaky --junit android/gradle=run1/TEST.xml --junit android/gradle=run2/TEST.xml   # JUnit·NUnit(--nunit) 결과 비교. --declared <실행 폴더>: qa.config projects 리포트를 Gate와 같은 이름표로
npm run build:cli                            # 배포용 CLI 번들 → packages/cli/dist (docs/adoption.md)
npm run qa -- gate --vitest <r> --playwright <r> --lcov <coverage/lcov.info> --base origin/main   # Quality Gate
npm run qa -- explore run --env <name> --max-steps 60   # (트랙 B) 선언된 테스트 환경 블랙박스 탐색 → .qa/explore/<run>/
npm run qa -- explore run --env <name> --req REQ-008,REQ-009 --max-steps 0   # (트랙 B3) REQ의 qa-checks로 명세 기반 검증 → design.md · findings.json · results.json
npm run qa -- trace --vitest <r> --results .qa/explore/<run>/results.json   # 블랙박스 판정을 추적성 매트릭스에 포함
npm run qa -- explore promote --finding F-<run>-<n>   # (트랙 B5) 확정 결함 재확인 → incidents/INC-… 초안 + 회귀 스펙(환경 regressionDir). --issue <file>: 장애 Issue 본문, --question F-…: 기획 확인 Issue 본문
npm run qa -- explore eval --faults evals/blackbox/faults.yaml --repeat 3   # (트랙 B) 결함 주입 sample-shop 평가 → reports/explore-eval/ (shop을 SHOP_TEST_API=1 로 먼저 실행, explore.yml 참고). --policy llm --model <tag>: LLM 정책 평가
npm run qa -- dashboard publish --eval reports/explore-eval/eval.json --data qa-data --run-id <id> --sha <sha> --ref main   # (트랙 B6) 평가를 qa-data 이력(index.json blackbox)에 기록 → 대시보드 블랙박스 섹션
npm run qa -- explore run --env <name> --policy llm --charter charters/sample-shop.md   # (트랙 B4) 로컬 LLM(Ollama, blackbox.llm.model)이 행동 선택. --judge unchecked|all: LLM 판단 오라클(최대 suspected)
npm run qa -- explore stop <run-id>     # 실행 중인 탐색을 다음 단계에서 중지 · explore resume <run-id>: checkpoint에서 이어서
gh workflow run coverage-lab.yml   # 기획서 기반 블랙박스 커버리지 실험(원본 + 결함 10개 병렬, 채점)
gh workflow run explore-target.yml -f repository=<owner/repo> -f req=REQ-001   # 다른 저장소의 웹앱을 CI에서 띄워 블랙박스 검증 (대상에 qa.config.mjs + requirements/ 필요)
```

## 7. 하지 말 것

- 비밀값(API 키, 토큰)을 코드·로그·리포트·테스트 픽스처에 남기지 않는다. GitHub Secrets만 사용.
- Quality Gate 임계값을 PR 안에서 몰래 낮추지 않는다. 변경 시 `docs/qa-strategy.md`와 함께 별도 PR.
- 커버리지를 맞추기 위한 assertion 없는 테스트를 만들지 않는다(Mutation Testing이 잡아낸다).
- (트랙 B) 블랙박스 탐색을 `qa.config` `blackbox.environments`에 선언되지 않은 URL, 운영 환경, 실제 사용자 계정에 대해 실행하지 않는다. 안전 장치(`docs/blackbox-qa.md` §9)를 끄는 옵션을 만들지 않는다.
- (트랙 B) LLM 판단만으로 결함을 "확정"으로 분류하지 않는다. 확정은 결정적 오라클 + LLM 없는 재실행 재현이 필요하다(ADR-025).
