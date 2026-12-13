# 아키텍처 설계 — AI-QA Framework

> 상태: 초안 v0.1 (2026-12-12) · 범위: 설계만, 구현 없음

## 1. 현재 저장소 분석

### 1.1 구조

| 항목 | 내용 |
|---|---|
| 종류 | Unity 6 (`6000.4.8f1`) 2D URP 게임 프로토타입 "Apartment_survival" |
| 소스 | `Assets/Scripts/*.cs` 6개, 총 314줄 (PlayerController, TopDownPlayerController, CameraFollow, DoorInteraction, SceneTransition, PlayerSpawner) |
| 씬 | `Floor1Scene`, `RoomScene` (문 상호작용 → 씬 전환 → 스폰 포인트) |
| 패키지 | `com.unity.inputsystem 1.19`, `URP 17.4`, `com.unity.test-framework 1.6` (설치만 됨, 테스트 0개) |
| 품질 인프라 | 테스트·CI·린터·브랜치 보호 없음. README 1줄. 커밋 1개(얕은 이력 기준) |
| JS/TS | `package.json` 없음. Nuxt/Node 관련 파일 없음 |

### 1.2 결론

요청된 기술 스택(Nuxt 3 / Vue 3 / TS / Vitest / Playwright)과 **기존 코드가 공유하는 부분이 없다.**
따라서 이 프레임워크는 사실상 **그린필드**로 설계하며, 기존 Unity 코드는 수정하지 않는다.

### 1.3 결정: 저장소 배치 → A 채택 (2026-12-12)

| 옵션 | 설명 | 장점 | 단점 |
|---|---|---|---|
| **A. 신규 저장소 (채택)** | `ai-qa-framework` 저장소를 새로 만들고 이 문서들을 이관 | 스택 분리, CI 단순, 템플릿 저장소로 재사용 쉬움 | 저장소 하나 추가 |
| B. 이 저장소 내 하위 폴더 | `qa-framework/` 하위에 npm workspace | 저장소 하나 유지 | Unity 대용량 에셋과 CI 경로 필터 관리 필요, 재사용성 낮음 |
| C. 루트 모노레포화 | Unity를 `game/`으로 이동 | 하나로 통합 | Unity 프로젝트 경로 변경 위험(메타/GUID) |

권장 근거: "재사용 가능한 프레임워크"가 목표이므로 **템플릿 저장소 + npm 패키지 + Reusable Workflow** 형태로 배포하기 쉬운 A가 맞다.
Unity 프로젝트는 향후 `runner`의 어댑터(Unity Test Framework → JUnit XML)로 **이 프레임워크의 사용자**가 될 수 있다(Phase 9 이후 선택 과제).

## 2. 설계 목표와 원칙

| 원칙 | 의미 |
|---|---|
| 오픈소스 우선 | 실행·리포트·대시보드 전 구간을 OSS + GitHub 무료 기능으로. 유료 요소는 LLM API 하나이며 **선택적 플러그인** |
| 도구 비종속 | git/Vitest/Playwright/Stryker/LLM은 어댑터 뒤에 둔다 → 교체 가능 |
| 표준 리포트 포맷 | 내부 결과는 CTRF(테스트), Istanbul(커버리지), mutation-testing-report-schema(뮤테이션)로 정규화 |
| 추적 가능성 | 요구사항 ↔ 테스트 ↔ 코드 ↔ 장애가 ID로 연결 |
| 점진 도입 | 각 모듈은 단독 실행 가능(CLI 서브커맨드). Phase별로 가치가 나오게 |
| 사람이 최종 결정 | AI 산출물은 PR로만 제안, 자동 merge 없음 |

## 3. 전체 구조

### 3.1 파이프라인 개요

```mermaid
flowchart LR
  R["requirements/REQ-*.md"] --> TD["테스트 설계<br/>(동등분할/경계값/결정표)"]
  TD --> AG["AI 테스트 생성<br/>testgen"]
  G["git diff"] --> IA["변경 영향 분석<br/>impact"]
  IA --> RUN["선택 실행<br/>runner"]
  AG --> RUN
  RUN --> U["Vitest"]
  RUN --> E["Playwright"]
  RUN --> M["Stryker<br/>incremental"]
  U & E & M --> N["결과 정규화<br/>CTRF/Istanbul/MTR"]
  N --> QG{"Quality Gate<br/>gate"}
  QG -->|pass/fail| PR["PR 체크 + 코멘트"]
  N --> DB[("qa-data 브랜치<br/>JSON 이력")]
  DB --> D["QA 대시보드<br/>Nuxt SSG → Pages"]
  INC["incidents/INC-*.md"] --> AG
  INC --> QG
```

### 3.2 저장소 레이아웃 (npm workspaces)

```
ai-qa-framework/
├─ apps/
│  ├─ sample-app/        # 검증용 Nuxt 4 앱 (SUT). 의도적으로 작은 도메인(예: 장바구니)
│  └─ dashboard/         # QA 대시보드 (Nuxt 4, nuxt generate → GitHub Pages)
├─ packages/
│  ├─ core/              # 공통 타입, zod 스키마, 설정 로더, 플러그인 인터페이스, 로거
│  ├─ requirements/      # REQ 파서, 수용 기준 추출, 추적성 매트릭스
│  ├─ impact/            # git diff → 의존 그래프 → 영향 받는 테스트/요구사항
│  ├─ testgen/           # LLM 어댑터, 프롬프트 템플릿, 생성→검증 루프
│  ├─ runner/            # Vitest/Playwright/Stryker 실행 및 결과 정규화
│  ├─ gate/              # Quality Gate 정책 엔진
│  ├─ incidents/         # 장애 문서 → 회귀 테스트 파이프라인, 보호 규칙
│  └─ cli/               # `qa` CLI (impact, run, gate, testgen, incident, report)
├─ requirements/         # REQ-001.md ...
├─ incidents/            # INC-2026-001.md ...
├─ qa.config.ts          # 프레임워크 설정 (임계값, 경로, 어댑터)
├─ .github/workflows/
└─ docs/  (architecture, roadmap, qa-strategy, adr/)
```

패키지 의존 방향(단방향): `cli → {gate, runner, impact, testgen, incidents, requirements} → core`.
`dependency-cruiser` 규칙으로 CI에서 강제한다.

### 3.3 모듈 설계

#### core
- `QaConfig` (zod) — `defineQaConfig()`로 `qa.config.ts` 작성, `c12`로 로딩(Nuxt와 같은 설정 로더).
- 플러그인 인터페이스: `ImpactProvider`, `TestRunner`, `LlmProvider`, `ReportStore`.
- 결과 스키마: `TestRunResult`(CTRF 호환), `CoverageSummary`, `MutationSummary`, `GateResult`.

#### requirements
- 형식: Markdown + YAML frontmatter.
  ```md
  ---
  id: REQ-012
  title: 장바구니 수량 변경
  priority: high          # risk 기반 테스트 우선순위
  components: [components/cart/**, composables/useCart.ts]
  ---
  ## 수용 기준
  - AC1: 수량은 1~99 사이 정수만 허용한다
  - AC2: 0 입력 시 항목을 삭제할지 확인 모달을 띄운다
  ```
- 파서: frontmatter는 `yaml`, 수용 기준은 `- ACn: ...` 줄 단위 파싱(Phase 2 구현). 형식이 단순해 remark AST가 필요 없어 의존성을 줄였다. 본문 구조 분석이 필요해지면 `unified`/`remark`로 교체.
- 테스트 매핑: Vitest 제목 `[REQ-012:AC1]`, Playwright `tag: '@REQ-012:AC1'`을 정규화 결과에서 추출. Playwright JSON 리포트는 태그의 `@`를 떼므로 `REQ-012:AC1`도 허용. AC는 명시적으로 참조될 때만 커버로 센다.
- 출력: 추적성 매트릭스(REQ × AC × 테스트 × 최근 결과), 미커버 AC 목록.

#### impact (Git Diff 기반 변경 영향 분석)
3단계로 정밀도를 높인다. 앞 단계만으로도 동작해야 한다.

| 단계 | 방법 | 도구 |
|---|---|---|
| L1 | 변경 파일 목록 | `git diff --name-status <base>...HEAD` (`simple-git`) |
| L2 | 모듈 의존 그래프 역추적 → 영향 테스트 파일 | 자체 스캐너(`packages/impact`): import·re-export·dynamic import·`vi.mock`, tsconfig 별칭(`~`), 워크스페이스 패키지 이름, Nuxt 자동 import·컴포넌트 (ADR-013) |
| L3 | 요구사항 매핑 | REQ frontmatter `components` glob ↔ 변경 파일 → 영향 REQ → 해당 태그의 E2E 선택 |

Nuxt 특이점: 컴포넌트·composable **auto-import**는 정적 import가 없어 그래프가 끊긴다.
→ `nuxt prepare`가 만드는 `.nuxt/components.d.ts`, `.nuxt/imports.d.ts`를 파싱해 "심볼 → 파일" 맵을 만들고, `.vue`/`.ts` 소스의 식별자 사용을 보조 엣지로 추가한다.

안전장치(fail-safe): 다음 경우 **전체 실행**으로 폴백한다 — `package*.json`, `nuxt.config.*`, `qa.config.*`, `vitest/playwright` 설정, `app.vue`, 레이아웃/미들웨어/플러그인 변경, 그래프 해석 실패.

추가 안전장치(Phase 3 구현): 소스 파일 삭제·이름 변경, 워크스페이스 밖 파일, Nuxt 타입 미생성 → 전체 실행. 워크스페이스 안의 비소스 파일(픽스처·에셋) → 그 워크스페이스 전체. 영향 받은 앱 소스가 어떤 REQ에도 연결되지 않으면 → 그 앱의 E2E 전체.

출력(`impact.json`): 변경 파일, 워크스페이스별 unit 테스트·E2E 스펙 선택(`all`/`selected`/`none`), 영향 REQ, 전체 실행 사유, 영향 파일 목록.

운영 모드(ADR-014): **shadow**(기본) — 테스트는 전부 돌리고 `qa impact verify`가 "선택했다면 놓쳤을 실패 테스트"(누락)를 매 PR 측정. **enforce** — 선택된 테스트만 실행. 저장소 변수 `IMPACT_MODE=enforce`로 전환, main push는 항상 전체.

#### testgen (AI 테스트 생성)
- `LlmProvider` 어댑터 (ADR-016, 사용법은 `docs/testgen.md`)
  - `ollama` (기본): 로컬 Ollama 네이티브 API — 구조화 출력 + `num_ctx`
  - `openai-compatible`: LM Studio, llama.cpp server, vLLM 등
  - `--template`: 모델 없이 설계표 틀과 `it.todo` 골격만 출력
- 생성 루프:
  1. 입력 수집: REQ 문서, 영향 소스, 기존 테스트 예시, `CLAUDE.md` 규칙
  2. **테스트 설계 표 생성** (기법·입력·기대값·근거 AC) → `test-design/REQ-012.md`
  3. 테스트 코드 생성
  4. 검증: `vue-tsc --noEmit` → `vitest run <file>` → `stryker run --mutate <변경 소스>`
  5. 실패 시 오류를 피드백해 최대 N회(기본 3) 재시도, 그래도 실패하면 초안 상태로 PR에 표시
- 품질 기준: 생성 테스트가 통과 **+ 생성 테스트만으로(다른 테스트 제외) 대상 소스의 mutant를 1개 이상 죽여야** 채택(의미 없는 테스트 차단). 격리는 임시 Vitest/Stryker 설정으로 한다.
- 기대값을 구현에 맞춰 고치는 것을 금지하고, 구현이 요구사항과 다르면 `SUSPECTED_BUG:`로 보고하고 중단한다(파일을 바꾸지 않은 경우만 인정).
- 실측으로 정한 구현 세부(Phase 6): 설계는 JSON(구조화 출력), **코드는 ```ts 블록**(JSON 문자열 안 코드는 소형 모델이 따옴표를 놓쳐 잘림), 모델 호출은 **`node:http` 스트리밍**(fetch의 5분 헤더 제한 회피), 잘못된 import 경로는 결정적으로 보정, 일부 실패 시 **salvage**(실패 테스트 제거 + 검토 목록).

#### runner
- Vitest: `vitest run --reporter=junit --reporter=json` + `vitest-ctrf-json-reporter`(또는 자체 변환), 커버리지 `@vitest/coverage-v8`(lcov, json-summary).
- Playwright: `playwright-ctrf-json-reporter` + HTML 리포트(trace는 실패 시만), `--shard` 지원.
- Stryker: `@stryker-mutator/vitest-runner`, `--incremental`, JSON 리포트.
- 모든 결과를 core 스키마로 정규화해 `.qa/results/<run-id>/`에 저장.

#### gate (Quality Gate)
- 규칙은 `qa.config.ts`의 선언형 정책. 규칙별 `level: error | warn`. 설정 파일은 Node 타입 스트리핑으로 그대로 import(ADR-011).
- 입력 파서: `git diff -U0`(탭·따옴표 경로 처리), lcov(`SF:` 상대/절대 경로 → 저장소 기준), 여러 lcov 병합.
- 입력: 정규화 결과 + `impact.json` + git diff. 출력: `gate-result.json`, GitHub Job Summary, PR 스티키 코멘트, exit code.
- 규칙 목록과 임계값은 `docs/qa-strategy.md` §5.

#### incidents
- `incidents/INC-YYYY-NNN.md`: YAML frontmatter(id, title, severity, status open|mitigated|resolved, occurredAt, requirements, components, issue) + 섹션(증상, 재현 절차, 기대 동작, 근본 원인, 재발 방지). 형식은 `incidents/README.md`.
- `packages/incidents`: 문서 파서·lint(중복 id, 미존재 REQ, resolved인데 회귀 테스트 없음), Issue Form 본문 → 문서 초안 변환. core만 의존.
- 회귀 테스트 생성은 testgen 엔진을 재사용(ADR-017): 대상이 장애이면 open/mitigated는 **실패해야 채택**(assertion 실패만 인정, mutation 생략), resolved는 요구사항과 같은 통과+mutation 검증. 파일은 `test/regression/<ID>.test.ts`.
- impact: `INC-YYYY-NNN`을 참조하는 테스트 파일은 항상 선택(always-run).
- 보호: `@INC-*` 태그 테스트가 삭제·skip·실패하면 Gate G3 실패.

#### dashboard
- Nuxt 4 SPA(`ssr: false`) + `nuxt generate` → GitHub Pages. 서버/DB 없음. 데이터는 실행 시 `<baseURL>data/`에서 읽는다(ADR-018).
- 데이터 흐름: `ci.yml` quality-gate가 `qa dashboard collect`로 실행 스냅샷(`snapshot.json`)을 artifact로 남김 →
  `dashboard.yml`(workflow_run)이 `qa dashboard publish`로 `qa-data` 브랜치에 `runs/<id>.json` + `index.json`(최근 200회 요약) 기록 → 빌드·Pages 배포.
- 스키마: `packages/core/src/dashboard.ts`(`runSnapshotSchema`, `dashboardIndexSchema`). 수집기·대시보드 모두 이 스키마로 검증.
- 화면(한 페이지, 모바일 우선): 실행 선택(`?run=` 링크 가능), 요약 지표(이전 실행 대비 증감), Quality Gate 규칙, main 추세(통과율·라인 커버리지·Mutation·AC 추적성),
  요구사항 추적성, 변경 영향, Mutation 낮은 파일, 장애 회귀·Flaky.
- 차트: 직접 그린 SVG(라이브러리 없음, ADR-018). 각 차트에 `aria-label` 요약과 값 표를 함께 둔다.
- 테스트: Vitest(유틸·컴포넌트·페이지, `registerEndpoint`), Playwright(route mock) + axe(WCAG 2.1 AA, 모바일·다크 모드).

#### Autonomous Black-box QA (트랙 B, 설계 단계)
- 소스 없이 URL·요구사항·기획서·테스트 계정으로 브라우저를 조작하며 기능·탐색 테스트를 수행하는 에이전트. 설계 전체는 `docs/blackbox-qa.md`.
- 새 패키지: `browser`(BrowserDriver 구현·안전 가드), `explore`(상태 모델·후보 생성·정책·예산·재실행), `oracle`(판정). 조립은 `cli`의 `qa explore`.
- 재사용: `requirements`(입력·기대값), `testgen`(설계표 스키마·보정 루프), `incidents`(결함 → INC), `runner`(판정 → `TestRunResult`), `gate`·`dashboard`(규칙·섹션 추가).

### 3.4 데이터 흐름 (PR 1회)

1. PR 생성/업데이트 → `ci.yml` 시작
2. `qa impact --base origin/main` → `impact.json`
3. 영향 unit + 영향 E2E(태그) + 변경 파일 mutation(incremental) 병렬 실행
4. 결과 정규화 → `qa gate` → 체크 상태 + PR 코멘트
5. CI 종료 → `dashboard.yml`이 스냅샷을 `qa-data`에 기록 → 대시보드 재배포(PR 실행도 기록, 추세는 main만)

## 4. 아키텍처 결정 기록 (ADR 요약)

| ID | 결정 | 근거 | 대안 / 기각 사유 |
|---|---|---|---|
| ADR-001 | **Nuxt 4.x 채택 (승인 2026-12-12), Nuxt 3 코드 호환 유지** | Nuxt 3는 2026-07-31 EOL로 보안 패치가 없음. 4.x는 Vue 3 기반이며 3→4 이전이 비교적 순탄 | Nuxt 3 고정: 신규 프로젝트에 EOL 버전은 부적절. Nuxt 5: 안정판 미확정 → Phase 9에서 재검토 |
| ADR-002 | Node 22 LTS 기준 + CI 22/24 매트릭스 (**ADR-020으로 대체**: 기준 24) | 요구 스택 준수. 단 22는 2027-04-30 EOL이므로 24 동시 검증 | 24 단독: 요구 스택과 불일치 |
| ADR-003 | Vitest **4.x** 고정 | `@nuxt/test-utils` v4가 Vitest 4를 요구, Stryker는 9.4부터 Vitest 4 지원 | Vitest 5(2026-09 출시): nuxt test-utils·Stryker 호환 미확인 → 확인 후 전환 |
| ADR-004 | 테스트 결과 표준 = CTRF JSON (+JUnit XML) | 도구 중립 JSON 스키마, Vitest/Playwright 리포터 존재 | Allure: 강력하지만 Java 기반 CLI 필요. 대시보드에 선택적 export로만 지원 |
| ADR-005 | Mutation = StrykerJS incremental, PR에서는 변경 파일만 | 전체 실행은 느림. incremental은 이전 결과를 재사용 | 전 파일 매 PR: CI 시간 과다 |
| ADR-006 | Quality Gate 자체 구현 | SonarCloud 등은 private 저장소 유료. 필요한 규칙이 단순 | SonarQube CE 자체 호스팅: 운영 부담 대비 이득 작음 |
| ADR-007 | 대시보드 = 정적 Nuxt + git 브랜치 저장 | 서버·DB·비용 0, 이력이 git에 남음 | DB+API 서버: 초기 규모에 과함. 데이터 커지면 SQLite/DuckDB WASM 검토 |
| ADR-008 | LLM은 어댑터, 기본 Claude Code, 로컬 모델 옵션 | AI 생성은 핵심 기능이지만 비용·벤더 종속 최소화 | 특정 SaaS 테스트 생성 서비스: 유료·폐쇄형 |
| ADR-009 | npm workspaces (turbo/nx 미사용), **npm 11** | 요구 스택이 npm. 패키지 수가 적어 빌드 오케스트레이터 불필요. Node 22 기본 npm 10.9는 이 의존성 조합에서 arborist `#loadPeerSet` 오류(`edgesOut` null)로 설치 실패 → CI에서 npm 11로 고정(2026-12-12 Phase 1에서 확인) | pnpm/turbo: 요구사항과 불일치, 필요 시 재검토 |
| ADR-011 | CLI는 빌드 없이 Node 내장 TypeScript 실행(type stripping)으로 실행 | Node 22.18+에서 기본 활성화. 빌드 단계·tsx 의존성 제거. 대신 `.ts` 확장자 import와 `erasableSyntaxOnly`(enum·namespace 금지) 필요 | tsc 빌드 / tsx: 배포(Phase 9) 시 필요하면 재검토 |
| ADR-012 | 패키지 경계 검사는 ESLint `no-restricted-imports`로 시작 | 규칙이 "core는 다른 패키지 import 금지, 기능 패키지는 core만" 정도로 단순 → 새 의존성 불필요 | dependency-cruiser: Phase 3 영향 분석 그래프에 쓰게 되면 규칙도 이관 |
| ADR-013 | 의존 그래프는 자체 경량 스캐너(정규식 + 문자열 인식 주석 제거) | Nuxt 자동 import/컴포넌트는 `.nuxt/*.d.ts`를 읽어야 해 어느 도구든 보강이 필요. 같은 그래프로 E2E·REQ 매핑까지 설명 가능하고 의존성 0. 누락은 안전장치 + shadow 측정으로 보완 | dependency-cruiser: .vue는 되지만 자동 import 미지원. `vitest related`: 모듈 그래프는 정확하지만 E2E·REQ 선택과 리포트를 못 만듦 |
| ADR-014 | 선택 실행은 shadow → enforce 순서로 도입 | 누락은 곧 회귀 놓침. 먼저 전체 실행과 비교해 누락 0을 확인한 뒤 전환 | 바로 enforce: 그래프 버그가 PR을 통과시킬 위험 |
| ADR-015 | G7 Mutation은 **PR의 추가된 줄에 놓인 mutant**로 점수 계산 | PR은 바뀐 파일만 Stryker로 돌리고(`--mutate`), 그중 이 PR이 추가·수정한 줄의 mutant만 센다 → 기존 코드의 약점이 새 PR을 막지 않으면서 새 코드는 엄격히 본다. main push는 전체 실행으로 추세 기록 | 파일 단위 점수: 한 줄 고쳐도 파일 전체 부채를 떠안음. 매 PR 전체 실행: 약 7분 |
| ADR-016 | AI 테스트 생성은 **로컬 LLM**(기본 Ollama 네이티브 API, OpenAI 호환 런타임 선택) | 별도 서버·유료 API 없이 개발자 PC나 CI 러너 안에서 실행. 네이티브 API를 쓰는 이유: 구조화 출력(`format`)과 함께 컨텍스트 길이(`num_ctx`)를 요청마다 지정 가능 — 소스가 프롬프트에 들어가 기본 컨텍스트를 넘기 쉬움 | 클라우드 API: 비용·코드 외부 전송. OpenAI 호환 API만: 컨텍스트 길이 지정 불가 |
| ADR-017 | 장애 회귀 테스트는 testgen 엔진에 **기대 결과(pass/fail)** 를 넘겨 재사용. 미해결 장애는 "지금 실패하는 테스트"만 채택하고, 생성·실행은 쓰기 권한 없는 작업에서 한다 | 장애를 재현하지 못하는 테스트는 회귀를 막지 못함. assertion 실패만 인정해 import 오류 같은 가짜 실패를 거름. Issue 본문은 외부 입력이라 프롬프트 인젝션으로 만든 코드가 토큰을 읽지 못하게 분리 | 별도 생성기: 중복 코드. 수정 후에만 테스트 생성: 재현 여부 확인 불가 |
| ADR-018 | 대시보드는 **SPA + 실행 시 데이터 로드**, 차트는 **직접 그린 SVG**. 스냅샷은 신뢰하지 않는 데이터로 취급 | 필요한 차트가 꺾은선 4개뿐이라 ECharts(약 1MB) 대신 수십 줄 SVG로 충분하고 접근성(값 표·aria)을 직접 통제. 데이터와 빌드를 분리해 CI마다 앱을 바꿀 필요가 없음. PR 실행의 스냅샷은 PR 코드가 만든 것이므로 같은 저장소 실행만 기록, 실행 정보는 workflow_run 이벤트 값으로 덮어쓰고, 스키마 검증·https 링크만 허용 | ECharts/vue-echarts: 번들 크기·의존성 대비 이득 적음(이전 설계에서 변경). SSR 사전 렌더링: 데이터가 바뀔 때마다 재빌드 필요 |
| ADR-019 | 재사용은 **번들된 CLI 하나(`@<owner>/aqf`, GitHub Packages) + Reusable Workflow(`qa.yml`)** | 저장소 안에서는 TS 소스를 Node 타입 스트리핑으로 바로 실행(ADR-011)하지만, Node는 node_modules 안의 `.ts`를 실행하지 않으므로 배포본은 JS여야 함. 내부 패키지 8개를 각각 배포하면 스코프 변경·버전 동기화 부담이 커서 Vite(이미 설치됨)로 zod·yaml까지 한 파일로 묶어 의존성 0개로 배포. 워크플로는 `cli-version: local` 자체 테스트(`qa-selftest.yml`)로 PR마다 검증 | 패키지별 배포: 이름 변경·버전 관리 비용. npm 공개 레지스트리: 계정·토큰 관리 필요(사용자 결정으로 GitHub Packages). 워크플로가 프레임워크 저장소를 직접 체크아웃: 버전 고정·캐시가 어려움 |
| ADR-020 | 런타임 기준선을 **Node 24 LTS**(≥24.15)로 승격, 22는 EOL까지 병행. Vitest 5는 별도 PR, Nuxt 5는 출시 후 재검토 | Node 22는 2027-04-30 EOL, 24는 2028-04 말까지 지원. Nuxt 최신 릴리스가 24.15+를 요구. Vitest 5는 생태계(test-utils 4.5, Stryker)가 준비됐지만 파괴적 변경(설정 탐색, 리포트 경로, `toThrow('')`)이 있어 "한 PR = 한 목적"에 따라 분리. Nuxt 5는 2026-12 기준 미출시(npm latest 4.7.1) | 22 즉시 제거: Node 22 사용자의 도입을 막음. Vitest 5 동시 적용: 원인 분리가 어려움 |
| ADR-021 | **Autonomous Black-box QA를 트랙 B로 추가**: 소스 없이 URL·REQ·기획서·테스트 계정으로 동작하는 탐색 에이전트. 새 패키지 `browser`·`explore`·`oracle`, 조립은 cli (`docs/blackbox-qa.md`) | 기존 기능은 모두 소스 기반이라 배포된 서비스의 기능·탐색 테스트를 못 함. 기능 패키지끼리 import 금지(ADR-012)를 지키려면 조립 지점이 cli여야 함 | 기존 testgen 확장: 소스·Vitest 검증 루프에 묶여 있음. 패키지 하나로 통합: 에이전트가 판정까지 맡게 되어 ADR-023 위반 |
| ADR-022 | 브라우저는 core `BrowserDriver` 인터페이스 뒤에 두고, **기준 구현은 in-process Playwright**, Playwright MCP는 선택 어댑터 | 안전 장치(요청 차단)와 확정 판정(LLM 없는 결정적 재실행)을 같은 프로세스에서 통제해야 함. Playwright는 이미 의존성(1.65)이고 trace·aria 스냅샷 제공 | Playwright MCP 기본: 브라우저가 별도 프로세스라 차단·재실행 통제가 간접적. Stagehand·browser-use: 자체 LLM 루프가 Explorer·Oracle과 중복, browser-use는 Python. 비전 기반(Skyvern 등): 비용·재현성 |
| ADR-023 | **Test Oracle을 에이전트와 분리**. Oracle은 관찰·행동·기대값만 받고 에이전트의 추론을 받지 않음. 기대값은 REQ·기획서·일반 규칙에서만 | 행동을 고른 모델이 결과까지 채점하면 확증 편향과 기대값 역산이 생김(CLAUDE.md 원칙과 동일) | 에이전트가 판정까지: 구현이 단순하지만 오탐·미탐을 설명할 수 없음 |
| ADR-024 | **LLM은 후보 중 선택만**. 후보(요소 ref + 결정적 입력값)는 코드가 만들고, LLM 출력은 `{candidateId, reason}` 스키마로 제한. LLM 없이 도는 결정적 정책을 항상 기준선으로 유지 | 환각 행동 제거, 페이지 텍스트 프롬프트 인젝션 완화, 소형 로컬 모델(ADR-016)로도 동작, 비용 0 기준선과 비교 가능 | 자유 행동 생성: 표현력은 크지만 안전 통제·재현·평가가 어려움 |
| ADR-025 | **확정 결함 = 결정적 오라클 실패 + LLM 없는 재실행에서 전부 재현**. LLM 판단만으로는 `suspected`까지. 판정은 확정·의심·기획 확인·정상·미검증 5종 | 자율 에이전트의 가장 큰 비용은 오탐. 확정 기준을 재현 가능성에 묶어 신뢰를 지킴 | 신뢰도 점수 하나: 사람이 행동을 정하기 어렵고 임계값 조정이 자의적 |
| ADR-026 | **안전은 드라이버 계층에서 강제**: 이름 있는 환경만 실행, production·거부 호스트 시작 거부, 읽기 전용 환경의 변경 요청 차단, 위험 행동 분류, 비밀값은 참조만 | 프롬프트·정책 계층의 안전은 우회될 수 있음. 요청 자체를 막아야 운영 데이터가 보호됨 | 프롬프트 지시만: 모델 오류·인젝션에 취약 |
| ADR-027 | 에이전트 성능은 **결함 주입 샘플(`apps/sample-shop`) + 대조군**으로 매 실행 측정(탐지율·확정 정확도·오탐률·재현율·비용). Gate 연동은 기준을 2주 유지한 뒤 warn부터 | impact의 shadow 모드(ADR-014)와 같은 접근: 측정 없이 자동화를 신뢰하지 않음. 기존 `sample-app`은 플랫폼 트랙의 비교 기준이라 분리 | 실제 서비스로만 평가: 정답(심은 결함)이 없어 탐지율을 계산할 수 없음 |
| ADR-010 | 의존성 업데이트 = Renovate(무료 GitHub App) | 그룹 업데이트, 버전 고정 정책 지원 | Dependabot: 가능하나 그룹·스케줄 제어가 약함(동등 대안) |

## 5. 비기능 요구사항

| 항목 | 목표 |
|---|---|
| PR 피드백 시간 | 영향 분석 경로에서 p50 ≤ 10분 |
| 재현성 | `npm ci` + 버전 고정 + Playwright 공식 Docker 이미지 또는 `npx playwright install --with-deps` 고정 버전 |
| 보안 | Actions는 커밋 SHA로 pin, `permissions` 최소화, `pull_request_target` 사용 금지(포크 코드 실행 방지), 비밀값은 Secrets |
| 확장성 | 새 러너/LLM은 플러그인 1개 추가로 지원 |

## 6. 라이브러리 및 버전 호환성 조사 (2026-12-12 기준)

> 이 작업 환경에서는 npm 레지스트리 직접 조회가 막혀 있어 공개 릴리스 노트·문서로 확인했다.
> Phase 1 시작 시 `npm view <pkg> version peerDependencies engines` 로 재확인하고 lockfile로 고정한다.

### 6.1 핵심 스택

| 패키지 | 권장 범위 | 확인 내용 | 상태 |
|---|---|---|---|
| Node.js | **24.15+ 기준**, 22.21+ 병행 | 24 LTS는 2028-04 말까지 지원(2026-12 기준 24.24.0). 22는 2027-04-30 EOL. Nuxt 최신 4.x·5는 24에서 24.15+ 요구 (ADR-020) | 확인 (2026-12-13) |
| nuxt | `~4.7` | Nuxt 3은 2026-07-31 EOL. 4.6.x는 Vite 8.4(rolldown 1.3)에서 `unctx` INVALID_EXTERNAL_ID 빌드 오류(nuxt/nuxt#37335) → 4.7로 상향(Phase 1에서 확인) | 확인 |
| vue | Nuxt가 요구하는 3.5.x 계열 | Nuxt peer에 맞춤 | Phase 1 재확인 |
| typescript | 5.x (Nuxt/vue-tsc 지원 범위) | vue-tsc 지원 범위에 맞춤 | Phase 1 재확인 |
| vitest | `~4.1` | Vitest 5.0(2026-09-03) 이후 `@nuxt/test-utils` 4.5.0이 `^5` 지원, Stryker vitest-runner는 `>=2`. 설정 탐색·리포트 경로 등 파괴적 변경이 있어 **별도 업그레이드 PR**로 진행 (ADR-020) | 재검토 (2026-12-13) |
| @nuxt/test-utils | `~4.0` | v4.0.0(2026-02)부터 Vitest 4 필수, 4.0.3까지 패치 | 확인 |
| @vitest/coverage-v8 | vitest와 동일 버전 | vitest와 함께 올려야 함 | 확인 |
| @vue/test-utils, happy-dom | 최신 안정판 | @nuxt/test-utils peer 범위 내 | Phase 1 재확인 |
| @playwright/test | `~1.65` | 1.65.2(2026-12-01)가 최신, 1.62부터 Node 20+ 요구. LTS 없음 → 월 1회 업데이트 | 확인 |
| @stryker-mutator/core, vitest-runner | `~10.1.1` | 10.1.1(Node ≥22, vitest ≥2 peer). Phase 5에서 7개 워크스페이스 모두 동작 확인 — Nuxt 테스트 환경·`.vue` 포함. **Vitest Browser Mode 미지원** → 컴포넌트 테스트는 happy-dom 환경으로 | 확인 |
| anthropics/claude-code-action | `@v1` (SHA pin) | GA v1, `prompt`/`claude_args` 입력 | 확인 |

### 6.2 보조 라이브러리 (모두 OSS)

| 용도 | 후보 | 라이선스 | 비고 |
|---|---|---|---|
| Git 조작 | simple-git | MIT | |
| 의존 그래프 | dependency-cruiser | MIT | .vue 지원, 규칙 검사 겸용 |
| 설정 로더 | c12 | MIT | Nuxt와 동일 |
| 스키마 | zod | MIT | |
| CLI | citty (또는 commander) | MIT | unjs 생태계 일관성 |
| Markdown | unified / remark | MIT | |
| HTTP 모킹 | msw | MIT | unit·E2E 공용 |
| 린트/포맷 | @nuxt/eslint + ESLint 9 flat config, Prettier | MIT | |
| 사용하지 않는 코드 | knip | ISC | 생성 테스트 정리에도 활용 |
| 리포트 | ctrf 리포터(vitest/playwright) | MIT | |
| 차트 | echarts + vue-echarts | Apache-2.0 / MIT | |
| PR 코멘트 | gh CLI(러너 기본 탑재) | MIT | 별도 Action 불필요 |

### 6.3 호환성 리스크

1. **Vitest 4 ↔ 5 분기**: nuxt test-utils·Stryker가 Vitest 5를 공식 지원하면 Renovate 그룹 PR로 함께 올린다.
2. **Nuxt 5 출시**: 출시 시 Nuxt 4는 6개월 후 EOL → sample-app/dashboard만 영향, 프레임워크 패키지는 Nuxt에 의존하지 않게 설계(core/impact/gate는 순수 Node).
3. **Node 22 EOL(2027-04)**: 2026-12-13 기준선을 24로 승격(ADR-020). 22는 EOL까지 unit 매트릭스로만 검증하고, EOL 후 지원을 제거한다.
