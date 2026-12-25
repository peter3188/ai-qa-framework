# QA 전략 · CI/CD · Quality Gate

> 상태: 초안 v0.1 (2026-12-12)

## 1. 목표

1. 결함을 **가능한 한 왼쪽(PR 단계)** 에서 찾는다.
2. 테스트가 "통과한다"가 아니라 **"결함을 잡을 수 있다"** 를 측정한다(Mutation Score).
3. 요구사항·코드·테스트·장애를 ID로 연결해 **무엇이 검증됐는지 설명 가능**하게 한다.
4. 같은 장애는 두 번 나지 않는다(장애 → 영구 회귀 테스트).

## 2. 테스트 피라미드와 책임

| 레벨 | 도구 | 대상 | 환경 | 실행 시점 |
|---|---|---|---|---|
| Static | ESLint, vue-tsc, dependency-cruiser | 문법·타입·아키텍처 규칙 | Node | 모든 PR |
| Unit | Vitest | 순수 함수, composable, `packages/*` | node | PR(영향분), main(전체) |
| Component / Nuxt | Vitest + @nuxt/test-utils + @vue/test-utils | 컴포넌트, Nuxt 런타임 의존 코드 | `nuxt`(happy-dom) | PR(영향분) |
| E2E | Playwright | 사용자 시나리오(REQ 단위) | 빌드된 앱, chromium | PR(영향 REQ 태그), nightly 3브라우저 |
| Mutation | StrykerJS | Unit/Component 테스트 효과성 | node/happy-dom | PR(변경 파일), nightly(전체) |
| Regression | Vitest/Playwright `@INC-*` | 과거 장애 | — | 모든 PR(항상 실행) |

비율 가이드: Unit·Component 70% / E2E 20% 이하 / 나머지 Static. E2E는 "핵심 사용자 흐름 + 장애 재현"에 한정한다.

## 3. 요구사항 기반 테스트 설계

1. 모든 기능은 `requirements/REQ-xxx.md`에 수용 기준(AC)으로 정의한다.
2. 각 AC에 대해 아래 기법 중 적합한 것을 선택해 **테스트 설계 표**를 만든다(사람 또는 AI).

| 기법 | 언제 | 예 |
|---|---|---|
| 동등 분할 | 입력 범위가 있을 때 | 수량: 유효(1~99) / 무효(≤0, ≥100, 소수, 문자) |
| 경계값 분석 | 범위 경계 | 0, 1, 99, 100 |
| 결정 테이블 | 조건 조합 | 회원등급 × 쿠폰 × 배송지 |
| 상태 전이 | 상태가 있는 UI·흐름 | 장바구니: 비어있음 → 담김 → 주문중 → 완료 |
| 오류 추측 | 경험·장애 이력 | INC 문서의 근본 원인 패턴 |

3. 우선순위는 위험 기반: `priority`(high/medium/low) × 변경 빈도. high REQ는 E2E 1개 이상 필수.
4. 추적성 매트릭스로 "AC가 테스트로 덮였는가"를 매 PR 확인한다. CI `trace` 잡이 결과를 Job Summary에 표로 남기고, 존재하지 않는 REQ/AC를 참조하면 실패한다(`--strict`).

## 4. AI 테스트 생성 운영 원칙

- AI는 **설계 → 코드** 순서로 생성하고, 기대값은 요구사항에서 도출한다(구현 역산 금지).
- 채택 조건: typecheck 통과 · 실행 통과 · 대상 소스의 mutant 1개 이상 kill · 중복 테스트 아님.
- 생성 PR에는 `ai-generated` 라벨, 사람 리뷰 1명 필수, 자동 merge 금지.
- 비밀값·개인정보는 프롬프트에 포함하지 않는다(입력 파일 allowlist).
- LLM이 없거나 실패해도 CI 본 파이프라인은 영향받지 않는다(별도 워크플로 `ai-testgen.yml`, 수동 실행).
- 모델은 로컬(개발자 PC의 Ollama 또는 Actions 러너 안)에서만 돌린다. 코드가 외부 API로 나가지 않는다(ADR-016).

## 5. Quality Gate

### 5.1 규칙 (초기값)

| # | 규칙 | 임계값 | 수준 | 근거 |
|---|---|---|---|---|
| G0 | 보조 CI 잡(impact, trace) | 성공 | error | 분석 단계가 깨진 채 merge 방지 |
| G1 | Lint / Typecheck (+ format, req lint) | 오류 0 | error | 기본 위생 |
| G2 | 선택 실행된 테스트 통과율 | 100% | error | 실패 테스트 merge 금지 |
| G3 | 장애 회귀(`@INC-*`) | 전부 실행·통과, 삭제/skip 0 | error | 재발 방지 |
| G4 | `.only` / 사유 없는 `.skip` | 0 | error | 실수 방지 |
| G5 | Diff coverage(변경 라인) | ≥ 80% | error | 전체 커버리지보다 신규 코드에 집중 |
| G6 | 전체 라인 커버리지 | 기준선 대비 −1%p 이상 하락 금지 | warn → Phase 5 이후 error | 점진 개선 |
| G7 | 변경된 줄의 Mutation Score | ≥ 60% (break), 목표 75% | error (Phase 5) | 테스트 효과성 (ADR-015) |
| G8 | 영향 REQ 의 high-priority AC 커버 | 100% | warn → Phase 6 이후 error | 추적성 |
| G9 | 새 Flaky 테스트 | 0 | warn | Phase 9에서 error |
| G10 | 아키텍처 규칙(ESLint `no-restricted-imports`, ADR-012) | 위반 0 | error | 패키지 경계 |
| G11 | 블랙박스 확정 결함(`qa explore`, 트랙 B6) | 0 | warn | 결정적 오라클 + 전부 재현된 결함(ADR-025)이 남아 있음을 알림 |
| G12 | 확정 결함의 회귀 전환(장애 문서 언급) | 대기 0 | warn | 확정 결함은 `qa explore promote`로 INC·회귀 테스트가 되어야 함(§8, 트랙 B5) |

- 임계값은 `qa.config.ts`에서 관리, 변경은 이 문서와 함께 별도 PR.
- 구현(Phase 4): `packages/gate` + `qa gate`. 각 규칙의 판정 근거:
  - G3: 테스트 결과의 `@INC-*` 테스트가 skip/실패면 위반, 테스트 파일에서 `INC-` 참조가 지워지고 다른 곳에 다시 추가되지 않으면 위반
  - G4: PR에서 **추가된 줄**만 검사. `.only`는 항상 위반, `skip`/`skipIf`/`fixme`/`xit`는 같은 줄이나 바로 윗줄에 `#123` 또는 URL이 있어야 허용
  - G5: `git diff -U0`의 추가 줄 중 lcov가 계측하는 줄만 분모. 측정 대상이 없으면(테스트·설정·문서만 변경) 통과. 커버리지 리포트가 없는 워크스페이스의 소스 변경은 실패로 보되, `impact.ignore`에 든 파일(문서·자체 워크플로로 검증하는 평가 픽스처 등)은 제외한다 — 테스트를 선택하지 않는 파일에 커버리지를 요구하지 않기 위해서이며, 임계값(80%)은 그대로다
  - G6: 기준선은 `qa-data` 브랜치 `index.json`에서 `baseBranch`(기본 main)의 가장 최근 실행 중 커버리지가 있는 값(PR 실행 제외). CI가 `qa gate --baseline`으로 전달하며, 기록이 없으면 건너뜀. 아직 warn이며 error 승격은 임계값 변경이므로 별도 PR
  - G11·G12(트랙 B6): `qa gate --explore <findings.json>…`로 받은 탐색 결과만 본다. PR CI는 브라우저 탐색을 하지 않으므로, 입력은 PR 밖에서 돈 탐색(예: 테스트 환경에 대한 nightly `qa explore run`)의 `findings.json`이다. 입력이 없으면 둘 다 skipped. G11은 `confirmed` 판정 수(의심·기획 확인은 요약에만), G12는 `incidents/*.md` 어디에도 id가 없는 `confirmed` 결함(`qa explore promote`가 초안에 finding id를 적는다). 이 저장소의 `ci.yml`은 아직 입력을 주지 않는다 — 결함 주입 평가(sample-shop)의 확정 결함은 의도된 결함이라 G11 대상이 아니다. 둘 다 warn이며 error 승격은 이 문서와 함께 별도 PR(CLAUDE.md §7)
  - G7: PR에서 바뀐 소스 파일만 Stryker 실행 → PR이 추가한 줄의 mutant만 점수에 포함. 점수 = (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage). 컴파일/런타임 오류·Ignored 제외. 살아남은 mutant 상위 5개를 코멘트에 표시
- Diff coverage를 기본으로 한 이유: 레거시가 있는 저장소에도 즉시 도입할 수 있고, "새 코드부터 좋게"가 현실적이다.
- Mutation 임계값 60%는 Stryker 기본 `break` 관행에 맞춘 출발점이며, 데이터가 쌓이면 상향한다.

### 5.3 Flaky 테스트 감지와 격리

- **감지**: `nightly.yml`이 같은 커밋으로 전체 테스트를 3번 돌리고 `qa flaky`로 비교한다. 결과가 섞인 테스트(통과·실패가 모두 나옴)와 재시도 후에만 통과한 테스트를 flaky로 본다. 격리되지 않은 flaky가 있으면 "Nightly flaky report" 이슈를 만들거나 갱신하고, 없으면 닫는다.
- **플랫폼 프로젝트**(`qa.config` `projects`: Android·iOS·React Native): nightly 플랫폼 잡이 단위 테스트를 같은 잡 안에서 3번 돌리고(`.github/actions/repeat-unit`), 실행마다 리포트를 따로 모아 `qa flaky --declared <실행 폴더>`로 같이 비교한다. 이름표는 Gate와 같은 `<platform>/<tool>`(예: `android/gradle`). 에뮬레이터·시뮬레이터 E2E는 1회 실행당 약 10분이라 반복하지 않는다. 다른 도구의 리포트는 `--junit 이름표=경로`, `--nunit 이름표=경로`로 직접 넣을 수 있다.
- **격리(quarantine)**: 원인을 고치는 동안 `qa.config`의 `flaky.quarantine`에 등록하면 그 테스트의 실패는 G2에서 빠지고 G9(warn)에 표시된다.
  - 필수 항목: `name`(리포트에 나온 테스트 이름 그대로), `issue`(수정을 추적하는 https 링크), `until`(마지막 적용일 YYYY-MM-DD, UTC). `file`(경로 또는 glob)은 선택.
  - 기한이 지나면 실패가 다시 G2에 잡히고, G9가 "격리 기한 지남"을 알린다. 연장하려면 PR에서 `until`을 바꾼다(리뷰에 드러남).
  - **장애 회귀 테스트(`@INC-…`)는 격리할 수 없다.** 항목이 있어도 무시되고 G2·G3이 그대로 검사한다.
  - 격리는 숨기는 장치가 아니다. G9는 격리된 실패와 현재 격리 중인 개수를 매 실행 Gate 코멘트에 보여 준다.
- G9의 error 승격(§5.1)은 임계값 변경이므로, nightly 데이터가 쌓인 뒤 별도 PR로 한다.

### 5.4 위험도 기반 자동 머지

2026-12-13 결정: 낮은 위험의 변경은 CI(Quality Gate) 통과 시 자동 머지하고, 높은 위험만 사람이 확인한다. Gate를 신뢰할 수 있는 범위만 자동화하고, Gate 자체를 바꾸는 변경은 사람이 본다.

| 위험도 | 기준 (`qa risk`, 하나라도 해당하면 높음) | 처리 |
|---|---|---|
| **높음** | `.github/**`(워크플로·권한), `qa.config.*`(임계값·격리), `CLAUDE.md`, `docs/qa-strategy.md`, `packages/gate/src/**`(판정 규칙), `packages/core/src/config.ts`(기본 임계값), 배포 스크립트 / 의존성 추가·변경·삭제 / 테스트 파일 삭제 / 1,500줄 초과 / 제목에 `!`(호환성 깨짐) / `risk:high` 라벨 | `risk:high` 라벨 + 이유 코멘트. **사람이 확인 후 머지** |
| **낮음** | 그 외: 버그 수정, 기능 추가·수정, 테스트 추가, 문서, 샘플 앱 | CI 통과 시 `auto-merge.yml`이 **자동 머지** 후 main CI 실행 |

- 기준은 `qa.config`의 `autoMerge`(`highRiskPaths`, `maxChangedLines`)로 바꿀 수 있다. 단 `qa.config` 변경 자체가 높음이라 사람이 본다.
- `hold` 라벨이 있으면 자동 머지하지 않는다. Draft PR도 머지하지 않는다.
- 판정은 PR이 아닌 main의 코드로 실행하며 PR 커밋은 diff만 본다. fork PR은 대상이 아니다.
- **다시 판정하는 시점**: ci 완료 때와, PR이 Draft에서 Ready로 바뀌거나 `hold`·`risk:*` 라벨이 바뀔 때(`pull_request_target`). 뒤의 경우 CI를 다시 돌리지 않고 **head 커밋의 마지막 ci 결과**를 쓴다. 그 커밋의 ci가 아직 안 끝났으면 아무것도 하지 않고 ci 완료 이벤트를 기다린다. 그래서 `hold`를 떼거나 Draft를 Ready로 바꾸면 바로 머지된다(CI 통과·낮음일 때).
- `pull_request_target`도 main의 워크플로·코드로 실행되며 PR 브랜치를 체크아웃하지 않는다(커밋은 fetch해서 diff만). 이 잡이 붙이는 라벨은 GITHUB_TOKEN으로 붙여서 다시 이벤트를 만들지 않는다.
- **후속 지표**: 자동 머지된 PR 중 이후 장애(INC)·되돌리기로 이어진 비율을 대시보드에 추가하고, 이 비율이 낮게 유지되면 높음 기준을 좁힌다.

### 5.2 결과 표시
- GitHub Job Summary(표), PR 스티키 코멘트(규칙별 ✅/⚠️/❌ + 생존 mutant 상위 5개 + 영향 REQ 목록), 체크 이름 `quality-gate`.
- 코멘트는 `<!-- aqf-quality-gate -->` 표식으로 찾아 **같은 코멘트를 갱신**한다(푸시마다 새 코멘트 X). 포크 PR은 권한이 없어 Job Summary만 남는다.
- `reports/gate/gate.json`(metrics 포함)은 30일 보관 → Phase 8 대시보드 입력.

## 6. CI/CD 설계 (GitHub Actions)

### 6.1 워크플로 목록

| 파일 | 트리거 | 내용 |
|---|---|---|
| `ci.yml` | `pull_request`, `push: main` | 정적검사 → 영향 분석 → unit/e2e/mutation 병렬 → gate. mutation은 영향 분석이 고른 npm 워크스페이스마다 잡 하나(`qa run --list-workspaces` → matrix, 워크스페이스별 Stryker incremental 캐시). 고를 것이 없으면 잡을 건너뛴다(G0 통과) |
| `nightly.yml` | `schedule` (매일 02:23 KST), `workflow_dispatch` | 전체 unit·E2E(chromium)를 병렬 3회 실행 → `qa flaky`로 비교 → "Nightly flaky report" 이슈 갱신 (§5.3). 전체 mutation은 main push, 영향 분석 누락은 shadow 모드 `qa impact verify`가 담당 |
| `ai-testgen.yml` | PR 라벨 `ai:generate-tests`, `workflow_dispatch` | testgen → 검증 → 대상 브랜치로 별도 PR |
| `incident.yml` | Issue 라벨 `incident`, `workflow_dispatch`(issue 번호) | INC 문서 + 재현 테스트 초안 → 리뷰 브랜치 + Issue 코멘트 |
| `qa.yml` | `workflow_call` | 다른 저장소용 재사용 파이프라인 (docs/adoption.md) |
| `qa-selftest.yml` | PR(qa.yml·번들 설정 변경 시), `workflow_dispatch` | 이 저장소에서 `qa.yml`을 로컬 빌드 CLI로 실행해 검증 |
| `release.yml` | 태그 `v*`, `workflow_dispatch` | CLI 번들 → GitHub Packages 배포 + GitHub Release |
| `auto-merge.yml` | `workflow_run`(ci 완료, 같은 저장소 PR), `pull_request_target`(Ready 전환, `hold`·`risk:*` 라벨 변경) | `qa risk` → 낮음은 자동 머지 + main CI 실행, 높음은 라벨·코멘트 (§5.4) |
| `dashboard.yml` | `workflow_run`(ci 완료, 같은 저장소만), `workflow_dispatch` | 스냅샷을 `qa-data`에 기록 → 대시보드 빌드 → Pages 배포 |

### 6.2 `ci.yml` 작업 그래프

```mermaid
flowchart LR
  S["setup<br/>npm ci 캐시"] --> L["static<br/>lint·typecheck·req lint"]
  S --> I["impact<br/>qa impact → impact.json"]
  I --> U["unit<br/>영향 테스트 + coverage"]
  I --> E["e2e<br/>영향 REQ 태그, shard"]
  I --> M["mutation<br/>변경 파일, incremental"]
  L & U & E & M --> G["quality-gate<br/>필수 체크"]
```

핵심 설정
- `actions/checkout` `fetch-depth: 0`(diff 계산용) — 대형 저장소면 `git fetch --depth=<n> origin main`으로 제한
- `actions/setup-node` `node-version: 22` + `cache: npm`, 매트릭스 `[22, 24]`는 unit에만
- Playwright 브라우저: `~/.cache/ms-playwright`를 Playwright 버전 키로 캐시
- `concurrency: ${{ github.workflow }}-${{ github.ref }}`, `cancel-in-progress: true`
- `permissions: contents: read` 기본, gate 잡만 `pull-requests: write`
- 모든 서드파티 Action은 커밋 SHA로 pin, Renovate가 갱신
- 포크 PR: 비밀값 없는 경로만 실행(AI 생성·대시보드 배포는 내부 브랜치 한정), `pull_request_target` 사용 금지
- 실패 artifact: Playwright HTML 리포트·trace, Stryker HTML, coverage lcov (보존 14일)
- 선택 실행 모드: 기본 **shadow**(전부 실행 + 누락 측정), 저장소 변수 `IMPACT_MODE=enforce`면 선택분만 실행. 누락이 0이 아니면 Job Summary에 ❌로 표시된다.

### 6.3 브랜치 전략
- `main` 보호: 직접 push 금지, PR 리뷰 1명, 필수 체크 `quality-gate`, 최신 상태 요구.
- 브랜치 이름: `feature/*`, `fix/*`, `docs/*`, `chore/*`, AI 생성은 `ai/testgen/<원본브랜치>`.
- merge 방식: Squash merge, 제목은 Conventional Commits.

### 6.4 배포(CD)
- 이 프레임워크의 CD 대상은 **대시보드(GitHub Pages)** 와 **패키지 릴리스(Phase 9, Changesets 기반 버전·변경 로그)** 이다.
- sample-app은 검증용이므로 배포하지 않는다(E2E는 CI 내 `nuxt build && nuxt preview`).

## 7. 운영 장애 기반 회귀 테스트 프로세스

1. 장애 발생 → Issue Form(`.github/ISSUE_TEMPLATE/incident.yml`)으로 등록(심각도, 증상, 재현 절차, 기대 동작, 관련 REQ·파일) → 라벨 `incident`
2. `incident.yml` 워크플로:
   - `draft` 작업(읽기 전용 토큰, git 자격 증명 저장 안 함): `qa incident new`로 `incidents/INC-YYYY-NNN.md`(status: open) 초안 →
     `qa incident test`로 로컬 LLM이 **지금 실패하는(장애를 재현하는) 테스트** 생성. 통과해 버리거나 assertion이 아닌 오류로 깨지는 테스트는 거부.
     모델이 재현하지 못하면 `it.todo` 골격만 남긴다.
   - `publish` 작업(쓰기 권한): 산출물 파일만 복사해 `incident/<ID>-<run>` 브랜치로 push, Issue에 PR 링크 코멘트. 생성 코드를 실행하지 않는다.
   - 분리 이유: Issue 본문과 그로부터 만든 테스트는 신뢰할 수 없는 입력이므로 쓰기 토큰이 있는 곳에서 실행하지 않는다.
3. 개발자가 같은 브랜치에서 수정 → 재현 테스트가 통과로 바뀜 → 근본 원인·재발 방지를 채우고 `status: resolved` → PR
4. 보호 장치
   - `@INC-YYYY-NNN` 테스트는 변경 영향과 무관하게 **항상 선택**된다(`qa impact`의 always-run, enforce 모드에서도).
   - G3: `@INC-*` 테스트가 실패·skip되거나 참조가 삭제되면 Gate 실패.
   - `qa incident lint`(CI static): 문서 형식, 존재하지 않는 REQ 참조, **resolved 장애에 회귀 테스트가 없으면 오류**(open이면 경고).
5. 분기별 회고: 근본 원인 패턴을 "오류 추측" 체크리스트와 AI 프롬프트에 반영

## 8. 품질 지표 (대시보드)

대시보드(`apps/dashboard`, ADR-018)는 실행마다 아래 값을 보여 주고, 추세 차트는 main 실행만 사용한다. 목표를 못 미치는 카드는 "미달"로 표시한다(색만으로 구분하지 않음).

| 지표 | 정의 | 목표 |
|---|---|---|
| PR 피드백 시간 | PR 이벤트 → gate 완료 p50 | ≤ 10분 |
| Mutation Score | 전체 / 변경 파일 | 75% / 60% 이상 |
| Diff coverage | 변경 라인 커버 비율 | ≥ 80% |
| 추적성 | 테스트로 덮인 AC 비율 | high 100%, 전체 90% |
| 영향 분석 누락률 | nightly 실패 중 PR 선택에서 빠졌던 비율 | 0% |
| Flaky 비율 | 재시도 후 통과한 테스트 / 전체 | < 1% |
| AI 채택률 | 채택된 생성 테스트 / 생성 시도 | 추적(목표는 데이터 확보 후) |
| 장애 재발 | 같은 근본 원인 장애 재발 수 | 0 |

## 9. 비용 원칙

- 모든 도구는 OSS, CI는 GitHub Actions 무료 한도 내(public 저장소 무료, private은 분당 과금 → 영향 기반 실행과 캐시로 절감).
- 유일한 과금 가능 요소는 LLM API이며 수동/라벨 트리거 + 상한 + 로컬 모델 대안으로 통제한다.
- SonarCloud, Allure TestOps, BrowserStack 등 유료 SaaS는 사용하지 않는다(필요 시 선택 어댑터).
