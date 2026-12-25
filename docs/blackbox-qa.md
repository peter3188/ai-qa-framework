# Autonomous Black-box QA 설계

> 상태: 설계 v0.1 (2026-12-13) · 구현 전 문서 · 트랙 B (플랫폼 확장 Phase 11b–14와 독립)
> 관련: `docs/architecture.md`(ADR-021~027 요약), `docs/roadmap.md`(트랙 B), `docs/qa-strategy.md`

## 0. 요약

지금까지의 프레임워크는 **소스코드가 있는 화이트박스 QA**다. 변경 영향 분석·mutation·testgen 모두 저장소 안의 코드를 읽는다.
이 문서는 그 위에 **소스 없이 URL·요구사항·기획서·테스트 계정만으로 동작하는 QA 에이전트**를 추가하는 설계다.

에이전트는 실제 브라우저를 조작하고, 관찰한 화면에 따라 다음 행동을 고르며, 테스트 설계 기법(동등분할·경계값·결정표·상태전이·오류 추정)과
탐색적 테스트를 수행한다. 판정은 에이전트와 분리된 **Test Oracle**이 하고, 결과는 5가지 판정(확정 결함·의심 결함·기획 확인 필요·정상·미검증)으로 나뉜다.
결함은 결정적 재실행(replay)으로 재현을 확인한 뒤 보고하고, 기존 `incidents`·`testgen` 흐름으로 회귀 테스트가 된다.

설계 원칙 다섯 가지:

1. **LLM은 고르고 해석한다. 실행·재현·판정의 기준은 결정적이다.** 입력값 생성(경계값 등), 재실행, 확정 판정은 LLM 없이 동작한다.
2. **에이전트는 자기 결과를 채점하지 않는다.** 행동 결정(agent)과 판정(oracle)을 별도 패키지로 나누고, 판정에 쓰는 기대값은 요구사항에서만 온다.
3. **안전이 기능보다 먼저다.** 허용되지 않은 환경에서는 시작조차 하지 않고, 데이터를 바꾸는 요청은 드라이버 계층에서 막는다.
4. **기존 모듈 재사용.** 새 패키지는 기존 패키지가 할 수 없는 일(브라우저 조작, 탐색 상태, 판정)만 맡는다.
5. **측정 가능해야 도입한다.** 결함을 심은 샘플 서비스로 탐지율·오탐률·재현율·비용을 매 실행 측정한다(impact의 shadow 모드와 같은 접근).

---

## 1. 현재 구현 상태 분석 (2026-12-13, main `e09188e`)

### 1.1 완료된 것

| Phase | 내용 | 상태 |
|---|---|---|
| 1–5 | 모노레포·CI, 요구사항·추적성, 변경 영향 분석(shadow), 결과 정규화·Quality Gate G0–G10, Stryker mutation | 완료 |
| 6–7 | 로컬 LLM testgen(설계표 → 코드 → typecheck/test/mutation 검증), 장애 문서·회귀 테스트 생성 | 완료 |
| 8–9 | QA 대시보드(GitHub Pages), 번들 CLI `@peter3188/aqf` v0.1.0, 재사용 워크플로 `qa.yml`, flaky 격리, 위험도 기반 자동 머지 | 완료 |
| 10 | 멀티 플랫폼 공통 기반(JUnit·NUnit·PIT·JaCoCo·Cobertura 어댑터, `qa.config projects`) | 완료 |
| 11a | Android 샘플(JUnit 5·JaCoCo·PIT·Maestro), `qa run --platform` | 완료 (#21) |

### 1.2 모듈별 재사용 판단

| 모듈 | 지금 하는 일 | 블랙박스 QA에서의 역할 | 판단 |
|---|---|---|---|
| `core` | 설정·결과·추적성·영향·게이트·mutation·LLM·대시보드 스키마, `LlmProvider`·`ProcessRunner`·`GitClient` 인터페이스 | 새 스키마(관찰·행동·판정·결함·실행)와 `BrowserDriver`·`Oracle` 인터페이스 추가. `testTechniqueSchema`, `LlmProvider` 재사용 | **확장** |
| `requirements` | REQ 문서 파서, AC 추출, 추적성 매트릭스 | 에이전트 입력(무엇을 검증할지)과 Oracle 기대값의 원천. 탐색 결과도 `[REQ-001:AC2]` 참조로 매트릭스에 들어감 | **그대로 재사용** |
| `testgen` | REQ + 소스 → 설계표 → Vitest 코드 → 검증 | 설계표 생성 프롬프트·스키마는 재사용. 블랙박스는 소스가 없으므로 코드 생성 대신 "브라우저 시나리오"로 출력. 결함 → Playwright 회귀 스펙은 replay 기록에서 **결정적으로** 만들고, LLM 보정이 필요할 때만 testgen 루프 사용 | **부분 재사용** |
| `incidents` | INC 문서 파서·lint, Issue → 초안 변환 | 확정 결함 → INC 초안(`incidentFromIssue`와 같은 경로). 장애 이력의 근본 원인 → 오류 추정 휴리스틱 입력 | **그대로 재사용 + 입력 추가** |
| `runner` | Vitest·Playwright·JUnit 등 결과 → `TestRunResult` | 탐색 실행의 판정 결과를 `TestRunResult`로도 내보내 gate·trace·dashboard가 그대로 읽게 함. Playwright 회귀 스펙 실행 | **재사용** |
| `gate` | G0–G10 판정 | 새 규칙 G11(확정 결함)·G12(승격 대기)는 트랙 B 마지막에 **warn**으로 별도 PR | **규칙 추가만** |
| `dashboard` | 실행 스냅샷·추세 | 스냅샷 스키마에 선택 필드 `blackbox` 추가, 결함·평가 지표 섹션 | **확장** |
| `impact` | Git diff → 테스트 선택 | 블랙박스는 소스 diff가 없을 수 있음. 저장소 안의 대상(샘플)일 때만 REQ 영향 → 탐색 차터 우선순위에 사용 | **선택적 사용** |
| `cli` | 모든 명령의 조립 지점 | `qa explore …` 명령. 기능 패키지끼리 import 금지 규칙(ADR-012) 때문에 agent·oracle·browser의 조립은 cli에서 한다 | **확장** |

### 1.3 비어 있는 것 (새로 만들어야 하는 것)

- 실제 브라우저를 **관찰 → 결정 → 행동** 루프로 조작하는 계층 (지금 Playwright는 사람이 쓴 스펙만 실행)
- 소스가 없는 상태에서의 **화면 상태 모델**(어디까지 탐색했는가, 같은 행동을 반복하지 않았는가)
- 요구사항과 관찰을 비교하는 **판정기**(지금 판정은 테스트 코드 안의 assertion)
- 실행 환경 **안전 장치**(지금은 CI 안의 로컬 앱만 다루므로 불필요했음)
- 결함 주입 샘플과 **에이전트 성능 평가** 지표

---

## 2. 범위

### 2.1 핵심 요구사항 → 설계 위치

| # | 요구사항 | 설계 |
|---|---|---|
| 1 | 소스 없이 URL·요구사항·기획서·테스트 계정으로 동작 | §3.2 입력 계약 |
| 2 | 실제 브라우저 조작, 관찰에 따라 다음 행동 결정 | §4 에이전트 루프, §6 브라우저 어댑터 |
| 3 | 동등분할·경계값·결정표·상태전이·오류 추정·탐색적 테스트 | §4.3 기법별 전략 |
| 4 | Test Oracle 분리 | §5 |
| 5 | 확정·의심·기획 확인·정상·미검증 구분 | §5.3 판정 표 |
| 6 | 재현 절차·스크린샷·브라우저 기록과 함께 보고 | §7 |
| 7 | incidents·testgen과 연결해 회귀 테스트로 전환 | §8 |
| 8 | 상태 저장, 중복 행동 방지, 토큰 예산·최대 실행 횟수 | §4.4, §4.5 |
| 9 | 운영 데이터 변경 방지, 허용 환경에서만 실행 | §9 |
| 10 | 결함 주입 샘플로 탐지율·오탐률·재현율·비용 측정 | §10 |

### 2.2 하지 않는 것 (v1)

- 모바일 네이티브 앱 블랙박스 탐색: 브라우저만. 어댑터 인터페이스는 Maestro·Appium으로 확장 가능하게 둔다(§6.4).
- 보안 침투 테스트: 오류 추정에 이스케이프 확인용 문자열(`<b>`, `'`, 이모지)은 쓰지만, 공격 페이로드·인증 우회 시도는 하지 않는다.
- 성능·부하 테스트, 시각적 디자인 판정(픽셀 비교)은 범위 밖. 접근성은 axe 규칙 위반만 일반 오라클로 본다.
- 사람 없이 결함을 확정해 외부 이슈 트래커에 자동 등록: 승격(§8)은 항상 사람 확인을 거친다.

---

## 3. 전체 구조

### 3.1 구성 요소

```
                 ┌───────────────────────── qa explore (cli: 조립·예산·저장) ─────────────────────────┐
입력              │                                                                                   │
 URL·환경  ─────▶ │  Safety Guard ──▶ BrowserDriver (packages/browser)  ◀── Replayer (결정적 재실행)    │
 REQ·기획서 ────▶ │       ▲                 │ 관찰(aria 스냅샷·URL·네트워크·콘솔·스크린샷)               │
 테스트 계정 ───▶ │       │                 ▼                                                         │
 차터·예산  ────▶ │  Explorer (packages/explore)        Oracle (packages/oracle)                       │
                 │   - 상태 모델·중복 제거                - 일반 오라클(5xx·예외·a11y…)                 │
                 │   - 설계 기법 → 후보 행동               - 명세 오라클(REQ AC ↔ 관찰)                  │
                 │   - LLM 정책(후보 중 선택·해석)         - 일관성 오라클(새로고침·뒤로가기)             │
                 │                                       - 판정 분류(5종)                             │
                 └────────────────────────────────────────┬──────────────────────────────────────────┘
                                                          ▼
         .qa/explore/<run-id>/  journal.ndjson · checkpoint.json · artifacts/ · findings.json · run.json
                                                          ▼
       qa explore promote ──▶ incidents (INC 초안) ──▶ Playwright 회귀 스펙 (@INC-…) ──▶ G3 보호
       qa explore eval    ──▶ 평가 지표 ──▶ dashboard · (warn) G11/G12
```

### 3.2 입력 계약 (소스코드 불필요)

| 입력 | 형식 | 비고 |
|---|---|---|
| 대상 | `qa.config` `blackbox.environments[].baseUrl` | 이름 있는 환경만 허용(§9). CLI에서 임의 URL을 바로 받지 않음 |
| 요구사항 | 기존 `requirements/REQ-xxx.md` | `components`는 블랙박스에서 무시. 대신 선택 필드 `entry`(시작 경로)·`pages`(관련 경로 패턴)를 추가 |
| 기획서 | `specs/*.md` (자유 형식 Markdown) | PDF·Figma 등은 사람이 Markdown으로 옮기는 것을 v1 계약으로 함. 기획서 문장은 **기대값 후보**로만 쓰고, 확정 판정은 REQ AC에 연결된 것만(§5.3) |
| 테스트 계정 | 환경변수 이름 참조 `accounts: [{ role: 'member', user: 'QA_MEMBER_USER', password: 'QA_MEMBER_PASSWORD' }]` | 값은 설정·로그·리포트에 남기지 않음. 입력할 때 드라이버가 마스킹 |
| 로그인 절차 | `login: { account: 'member', steps: [...qa-checks 단계], successText: '…' }`. 입력값 `{user}`·`{password}`가 계정의 비밀값으로 바뀜 | 자유 탐색 시작 전과 결함 재실행(Replayer) 전마다 실행. trace 시작 **전**에 해서 trace에 비밀번호가 남지 않음. 실패하면 `environment-error`로 멈춤. 설계 모드 행은 자기 `setup`을 씀 |
| 차터 | `charters/*.md` 또는 CLI 인자 | 탐색 세션의 목적·범위·시간 상자(SBTM). 없으면 REQ에서 자동 생성 |
| 예산 | `blackbox.budgets` + CLI 덮어쓰기 | §4.5 |

---

## 4. 에이전트(Explorer)

### 4.1 루프

```
초기화: 안전 검사(§9) → 로그인(계정) → 시작 경로 → 관찰 O₀
반복:
  1. 관찰 Oₜ  = aria 스냅샷 + URL + 열린 대화상자 + 직전 행동 이후 네트워크·콘솔 이벤트
  2. 상태 추상화 Sₜ = hash(경로 패턴, 상호작용 요소의 역할·이름 구조)          (§4.4)
  3. Oracle.check(Oₜ₋₁ →aₜ₋₁→ Oₜ, 기대값) → 판정 이벤트                       (§5)
  4. 후보 행동 A = 설계 기법 생성기(§4.3) ∪ 화면의 미탐색 상호작용 요소
     A에서 안전 정책(§9)·중복(§4.4)·예산(§4.5)으로 거름
  5. 정책 π가 A에서 하나를 고름  (LLM: 후보 목록 + 차터 + 진행 상황 → 후보 id 하나와 이유)
  6. 드라이버가 실행, 저널에 기록, 체크포인트
종료: 차터 목표 달성 | 예산 소진 | 진행 없음(N회 연속 새 상태·새 판정 없음) | 사람 중단
마무리: 결함 후보마다 Replayer로 재현 시도 → 최소화 → 최종 판정 → 리포트
```

핵심은 **LLM이 행동을 만들지 않고 후보 중에서 고른다**는 점이다. 후보는 화면의 실제 요소 ref와 결정적으로 만든 입력값으로 구성되므로,
LLM 출력은 `{ candidateId, reason, expectation? }` 스키마로 제한된다. 이렇게 하면 (1) 존재하지 않는 요소를 누르는 환각이 없고,
(2) 페이지 안의 문장이 "이 버튼을 눌러라"라고 해도 후보 밖 행동은 불가능하며(프롬프트 인젝션 완화, §9.4), (3) 소형 로컬 모델로도 동작한다.

LLM이 없거나 예산이 바닥나면 정책 π는 **결정적 휴리스틱**(미방문 전이 우선 → 미커버 AC 우선 → 오류 추정 목록 순)으로 대체된다.
이 모드가 비용 0 기준선이 되고, 평가(§10)에서 LLM 정책이 기준선보다 나은지 측정한다.

### 4.2 두 가지 실행 모드

| 모드 | 입력 | 목표 | 종료 조건 |
|---|---|---|---|
| `design` (명세 기반) | REQ 1개 이상 | AC별 설계표를 만들고 각 행을 브라우저에서 수행 | 설계표의 모든 행이 판정됨 |
| `explore` (탐색적) | 차터(+선택 REQ) | 상태·전이 커버리지를 넓히며 이상 동작 발견 | 시간 상자·예산 소진, 진행 없음 |

`design` 모드도 고정 스크립트가 아니다. "경계값 99를 입력하라"는 목표만 있고, 그 입력란을 찾아가는 경로는 관찰에 따라 정한다.

### 4.3 기법별 전략

설계표는 testgen의 `testDesignSchema`(`criterion`, `technique`, `input`, `expected`)를 그대로 쓰고, 기법 enum에 `exploratory`를 추가한다.
(CLAUDE.md §5 "설계표를 먼저 출력" 규칙을 블랙박스에도 적용: 실행 전에 `design.md`를 남긴다.)

| 기법 | 후보 생성 방법 | LLM 역할 |
|---|---|---|
| 동등분할 | 입력란의 제약을 모아 클래스 생성. 제약 출처: ① REQ AC 문장 ② HTML 속성(`type`·`min`·`max`·`maxlength`·`pattern`·`required`) ③ 화면 문구(placeholder·도움말) | 문장에서 제약 추출(구조화 출력). 추출 결과는 설계표에 출처와 함께 기록 |
| 경계값 | 숫자·길이·날짜 범위마다 `min-1, min, min+1, max-1, max, max+1` + 형식 경계(소수·공백·전각 숫자) **결정적 생성** | 없음 |
| 결정표 | AC에서 조건·행동 추출 → 조건 조합 표. 조합 폭발 시 pairwise(결정적 알고리즘) | 조건·행동 추출 |
| 상태전이 | 탐색으로 얻은 상태 그래프(§4.4)에서 미방문 전이·0-switch(전이 1회)→1-switch(연속 2회) 커버 목표. 명세에 상태 모델이 있으면 기대 그래프와 비교 | 기대 상태 모델 추출(선택) |
| 오류 추정 | 휴리스틱 카탈로그: 중복 제출, 제출 직후 뒤로가기·새로고침, 두 탭 동시 수정, 긴 문자열·이모지·앞뒤 공백·HTML 특수문자(이스케이프 확인용), 빈 목록·1개·많은 항목, 세션 만료 후 행동, 브라우저 언어·시간대 경계 + **INC 문서의 근본 원인**(`incidents`에서 읽음) | 화면에 맞는 휴리스틱 선택 |
| 탐색적 | SBTM 차터 + 투어 휴리스틱(기능 투어, 데이터 투어, 뒤로가기 투어, 경계 투어) | 차터 해석·다음 투어 선택·관찰 요약 |

### 4.3.1 검증 힌트 `qa-checks` (B3 구현)

LLM 없이(B3) 수용 기준을 브라우저 검증으로 바꾸기 위해, REQ 문서에 **기계가 읽는 검증 힌트**를 둔다. 자유 문장 AC를 LLM이 힌트로 바꾸는 것은 B4다.

- 위치: REQ 문서의 `## 블랙박스 검증` 절 안 ```` ```qa-checks ```` YAML 블록(스키마 `requirementChecksSchema`, `packages/core/src/blackbox-spec.ts`). 수용 기준 목록과 다른 절이라 `req lint`·추적성에 영향이 없다.
- 요소는 **역할 + 접근 가능한 이름**(`{ role: button, name: 변경 }`, 정규식은 `/…/`, 링크는 `url` 필터)으로만 가리킨다. 실행 중 현재 화면의 관찰에서 찾으므로 CSS 선택자·고정 스크립트가 없다. 시작 경로와 준비 단계(`setup`)는 힌트가 정한다(상태 그래프 탐색으로 목표 화면을 찾는 것은 B4).
- 세 가지 형식:

| 형식 | 쓰임 | 생성 |
|---|---|---|
| 시나리오(`act` + `expect`) | 동등분할 대표값, 상태전이, 오류 추정 | 1행 |
| 입력 영역(`field` + `domain`) | 경계값·동등분할. `integer`·`length` 범위는 AC에서, `html`은 실제 입력란의 `min`/`max`/`maxlength`/`required`에서 | `min-1·min·min+1·중간·max-1·max·max+1·큰 값` + 소수·문자·빈 값. AC가 기대를 정하지 않은 클래스는 행을 만들지 않음 |
| 결정표(`factors` + `rules`) | 조건 조합 | 2요인까지 전체, 3요인 이상 pairwise(결정적 탐욕 알고리즘). 어떤 규칙도 정하지 않은 조합은 행을 만들지 않음 |

- 기대 검사(명세 오라클): `textVisible`·`textHidden`·`valueEquals`·`urlMatches`·`elementState`·`countEquals`·`noChange`(실행 전후 값 비교)·`labeledValue`(용어→값, 예: 할인 → 3,000원)·`ordered`(숫자 순서). 일관성 오라클: `consistency.afterReload`·`afterBack`. 요소를 가리키는 기대(`elementState`·`countEquals`)는 탐색기가 조작할 수 있는 요소(버튼·링크·입력란 등)에서 먼저 찾고, 없으면 aria 스냅샷의 모든 요소 줄(제목·목록 항목·표 칸 등)에서 찾는다(커버리지 실험에서 발견: 전에는 `heading` 대상이 늘 0개로 세어졌다).
- `unspecified.acceptedIf`: AC가 정하지 않은 입력(예: 소문자 쿠폰)을 화면이 **받아들이면** `spec-question`(기획 확인 필요), 거부하면(보수적 동작) 통과.
- 단계: `navigate` · `click` · `clickTwice` · `fill` · `press` · `reload` · `back` · `waitFor: { text, timeoutMs }`. `waitFor`는 글자(또는 `/정규식/`)가 aria 스냅샷에 나타날 때까지 기다린다(기본 30초, 최대 5분). 한 판이 시간으로 끝나는 게임처럼 결과 화면이 늦게 나오는 흐름용이며, 재실행·회귀 스펙도 같은 방식으로 기다린다.
- 실행: 행마다 데이터 초기화(`resetCommand`) → 새 브라우저 컨텍스트 → 준비 → 검증 단계 → 기대 검사. 실패한 행은 같은 방식으로 `maxReplayAttempts`번 다시 실행하고(LLM 없음), **모두 재현된 결정적 실패만 `confirmed`**(ADR-025). 확정된 행은 준비 단계를 하나씩 빼 보며 최소화한다.
- 산출물(`.qa/explore/<run>/`): `design.md`(실행 전 설계표), `findings.json`, `results.json`(`[REQ-008:AC2] (explore) …` 형식 `TestRunResult` → `qa trace --results`), `report.md`, 실패 화면 스크린샷.
- 탐색(explore) 모드의 결함도 같은 Replayer로 재실행한다. 기록된 행동의 `ref`는 낡았으므로 저장된 역할·이름 로케이터로 다시 찾고, 앞부분 행동을 잘라 가며(이분 탐색) 최소화한다.
- 상태전이 커버리지: 탐색 실행에 `transitionPairs`(연속 전이 쌍 = 1-switch) 수를 기록한다. 쌍을 목표로 후보를 고르는 정책은 B4.

### 4.4 상태 모델과 중복 행동 방지

- **관찰 정규화**: aria 스냅샷에서 숫자·날짜·ID처럼 바뀌는 텍스트를 자리표시자로 바꾸고, 상호작용 요소(링크·버튼·입력·선택)의 역할·접근 가능한 이름·활성 여부만 남긴다.
- **추상 상태** `S = hash(경로 패턴, 정규화된 상호작용 구조, 열린 대화상자)`. 경로 패턴은 `/products/123` → `/products/:id`(숫자·UUID 세그먼트 치환).
- **행동 서명** `sig(a) = (S, 역할, 접근 가능한 이름, 입력 클래스)`. 같은 서명은 기본 1회만 실행(`maxRepeatPerSignature`, 재현 확인 실행은 별도 계산).
- **상태 그래프**: 노드 = 추상 상태, 간선 = 행동 서명. 방문 횟수와 새 판정 발생 여부를 기록해 "참신성 점수"를 계산하고, 후보 정렬에 쓴다.
- **루프 감지**: 같은 상태 순환이 k회 이상이면 그 순환의 행동을 금지 목록에 넣는다.
- 상태 폭발 대비: 목록 항목처럼 반복되는 구조는 대표 1–2개만 남기고 접는다(같은 역할·이름 패턴의 형제 요소).

### 4.5 예산과 저장

| 예산 | 기본값(초안) | 소진 시 |
|---|---|---|
| `maxSteps` (브라우저 행동 수) | 200 | 종료 → 미실행 설계표 행은 `not-verified` |
| `maxLlmCalls` | 100 | 결정적 휴리스틱 정책으로 전환 |
| `maxTokens` (입력+출력) | 400k | 결정적 정책으로 전환 |
| `maxWallMinutes` | 30 | 종료 |
| `maxRepeatPerSignature` | 1 | 후보에서 제외 |
| `noProgressLimit` | 25 단계 | 종료(새 상태·새 판정 없음) |
| `maxReplayAttempts` | 3 | 재현 판정에 사용 |

- 토큰 측정을 위해 `LlmProvider.complete`의 반환을 **선택 확장**한다: `completeWithUsage?(req) → { text, usage: { input, output } }`. 지원하지 않는 런타임은 문자 수 기반 추정치로 기록하고 리포트에 `estimated`로 표시.
- 저장 위치 `.qa/explore/<run-id>/`:
  - `journal.ndjson`: 추가 전용 이벤트 로그(관찰 요약·후보·선택·행동·판정·예산). 재개와 감사의 원본.
  - `checkpoint.json`: 상태 그래프·방문 서명·설계표 진행·예산 잔량. 매 단계 원자적 교체(임시 파일 → rename).
  - `artifacts/`: 스크린샷(판정 이벤트·결함 후보 시점만), Playwright trace(`trace.zip`), 네트워크 요약(HAR 대신 메서드·URL·상태·크기만, 본문 제외).
- `qa explore resume <run-id>`는 체크포인트에서 브라우저를 새로 열고 마지막 상태까지 **저널을 재생**해 이어간다. 재생 중 화면이 달라지면 그 지점부터 새 탐색으로 표시.

---

## 5. Test Oracle (`packages/oracle`)

### 5.1 분리 원칙

- Explorer는 `Oracle` 인터페이스만 안다(core). Oracle 구현은 Explorer의 프롬프트·추론·선택 이유를 **입력으로 받지 않는다**. 받는 것은 관찰 전후, 실행한 행동, 기대값뿐이다.
- 기대값의 출처는 REQ AC·기획서·일반 규칙 중 무엇인지 항상 기록한다. **구현(현재 화면)을 보고 기대값을 만들지 않는다**(CLAUDE.md의 "기대값 역산 금지"와 같은 원칙).
- LLM 판정이 필요한 경우 Explorer와 **다른 호출·다른 프롬프트**로 하고, 근거 문장(AC 원문)과 관찰 증거(스냅샷 일부)를 함께 저장한다.

### 5.2 오라클 종류

| 종류 | 예 | 결정성 |
|---|---|---|
| 일반(generic) | HTTP 5xx, 처리되지 않은 JS 예외, 콘솔 error, 끊긴 링크(404), 화면에 `undefined`·`NaN`·`[object Object]`·번역 키 노출, 무한 로딩(시간 초과), axe 위반(심각도 serious 이상) | 결정적 |
| 명세(specification) | REQ AC를 **구조화된 기대 검사**로 변환: `textVisible`, `valueEquals`, `urlMatches`, `elementState`(disabled 등), `countEquals`, `noChange`(값이 바뀌지 않아야 함). 변환은 LLM이 하되, 평가는 결정적 | 변환은 LLM, 평가는 결정적 |
| 일관성(metamorphic) | 새로고침 후 값 유지, 뒤로가기 후 상태 복원, 같은 입력 두 번 → 같은 결과, 목록 정렬 후 개수 불변 | 결정적 |
| 판단(judgment) | 기대 검사로 표현이 안 되는 AC("적절한 안내를 표시한다") | LLM. 단독으로는 **확정 불가** |

`noChange`처럼 REQ-001 AC2("수량을 바꾸지 않는다")를 직접 표현하는 검사가 있어야, 소스 없이도 "잘못된 입력이 상태를 바꿨다"를 결정적으로 잡을 수 있다.

### 5.3 판정 분류

| 판정 | 조건 (모두 만족) |
|---|---|
| **확정 결함** `confirmed` | ① 결정적 오라클(일반·명세의 결정적 평가·일관성)이 실패 ② Replayer가 LLM 없이 `maxReplayAttempts` 중 **전부** 재현 ③ 기대값 출처가 REQ AC 또는 일반 규칙 |
| **의심 결함** `suspected` | 다음 중 하나: 판단 오라클(LLM)만 실패 / 재현이 일부만 됨(간헐) / 기대값 출처가 기획서뿐 |
| **기획 확인 필요** `spec-question` | 관련 명세가 없음, 명세끼리 충돌, AC가 측정 불가능하게 모호, 관찰 동작이 명세가 다루지 않는 경우 |
| **정상** `pass` | 설계표 행 또는 기대 검사가 결정적으로 통과 |
| **미검증** `not-verified` | 예산 소진, 선행 조건 실패(로그인 불가 등), 안전 정책으로 차단, 요소를 찾지 못함, 환경 오류(대상 서비스 다운) — **사유를 반드시 기록** |

규칙:

- 환경 오류(대상 전체가 5xx, 네트워크 단절)는 결함이 아니라 `not-verified`로 묶고 실행 전체에 경고를 단다. 결함 수가 환경 장애로 부풀지 않게 한다.
- 같은 근본 증상(같은 오라클·같은 추상 상태·같은 기대 검사)은 하나의 결함으로 합친다(중복 제거 키 = `oracle + state + check`).
- 판정은 설계표 행(AC)과 연결되어 `TestRunResult`로도 내보낸다: 제목 `[REQ-001:AC2] (explore) 0 입력 시 수량 유지`, 상태 pass/failed/skipped. 그래서 **추적성 매트릭스·대시보드가 코드 변경 없이** 블랙박스 결과를 보여 준다. `confirmed`만 failed, `suspected`·`spec-question`은 `other`, `not-verified`는 skipped.

---

## 6. 브라우저 어댑터

### 6.1 비교 (2026-12 조사)

| 도구 | 방식 | 장점 | 이 프레임워크와 맞지 않는 점 |
|---|---|---|---|
| **Playwright 라이브러리 (in-process)** | `@playwright/test`의 `playwright` API 직접 사용. `locator.ariaSnapshot()`로 관찰 | 이미 의존성에 있음(1.65), 같은 엔진으로 **결정적 재실행·trace·route 차단**까지 한 프로세스에서 통제, 프로토콜 왕복 없음 | LLM 친화 출력(ref 부여, 증분 스냅샷)을 직접 구현해야 함 |
| **Playwright MCP** (`@playwright/mcp`) | MCP 도구 서버. 접근성 스냅샷 + 요소 ref | 공식, LLM 친화 출력이 완성됨, Claude Code 등 MCP 호스트와 바로 연결 | 브라우저가 별도 프로세스라 네트워크 차단·재실행을 우리 코드가 직접 통제하기 어려움(서버 옵션의 origin 허용/차단 목록에 의존). 도구 호출마다 왕복 |
| **Chrome DevTools MCP** | DevTools 프로토콜 기반 MCP(1.0, 2026-05) | 네트워크·콘솔·성능 trace·감사 기능이 강함 | Chrome 전용, 행동 결정보다 진단 도구에 가까움 |
| **Stagehand** | Playwright 위에 `act/extract/observe/agent` | 자연어 행동, 코드와 AI 혼합 | 자체 LLM 루프가 우리 Explorer·예산·Oracle과 중복, 호스팅 브라우저(Browserbase) 중심 |
| **browser-use** | Python 자율 에이전트 | 개방형 작업에 강함 | Python 런타임 추가(스택 불일치), 행동 공간이 열려 있어 안전 통제·재현이 어려움 |
| **Skyvern 등 비전 기반** | 스크린샷 + 비전 모델 | 접근성 트리가 빈약한 화면에도 동작 | 비전 모델 비용, 클라우드 중심, 결정적 재실행 어려움 |

### 6.2 결정: `BrowserDriver` 인터페이스 + 2개 어댑터 (ADR-022)

> 구현 상태(B6, 2026-12-20): `playwright`(in-process)만 있다. `playwright-mcp`는 후속으로 보류 — roadmap B6 참고.

```ts
// packages/core — 인터페이스만 (구현은 packages/browser)
interface BrowserDriver {
  readonly name: string                       // 'playwright' | 'playwright-mcp' | …
  open(env: ResolvedEnvironment): Promise<void>
  observe(options?: { screenshot?: boolean }): Promise<Observation>
  act(action: BrowserAction): Promise<ActionOutcome>   // 요소 ref 기반, 스키마로 제한된 행동만
  events(): AsyncIterable<BrowserEvent>                 // 네트워크·콘솔·대화상자·탭
  startTrace(path: string): Promise<void>
  stopTrace(): Promise<string>
  close(): Promise<void>
}
type BrowserAction =
  | { kind: 'navigate'; path: string }                  // baseUrl 기준 상대 경로만
  | { kind: 'click' | 'hover'; ref: string }
  | { kind: 'fill'; ref: string; value: InputValue }    // InputValue = 리터럴 | { secret: 'QA_MEMBER_PASSWORD' }
  | { kind: 'select'; ref: string; option: string }
  | { kind: 'press'; key: 'Enter' | 'Tab' | 'Escape' | … }
  | { kind: 'back' | 'reload' }
  | { kind: 'wait'; for: 'network-idle' | 'dialog' }
```

| 어댑터 | 역할 | 기본 |
|---|---|---|
| `playwright` (in-process) | 탐색·재실행·회귀 스펙 생성의 **기준 구현**. 요소 ref는 aria 스냅샷 경로 + 역할·이름으로 만들고, 재실행 시 `getByRole(role, { name })` 로케이터로 변환해 저장 → 재실행·스펙 코드가 같은 로케이터를 씀 | ✔ |
| `playwright-mcp` (MCP 클라이언트) | MCP 호스트 안에서 돌리거나 외부 MCP 서버를 재사용할 때. 행동은 같은 `BrowserAction` 스키마로 변환. 재현 확인(Replayer)은 항상 in-process 어댑터로 다시 수행 | 선택 |
| (후보) `chrome-devtools-mcp` | 진단 보강용 관찰 소스(성능·네트워크 상세). 행동 어댑터로는 쓰지 않음 | 후속 |

선택 이유: 안전(§9)은 **네트워크 요청을 드라이버 안에서 가로채야** 확실하고, 확정 판정(§5.3)은 **LLM 없는 결정적 재실행**이 전제다. 둘 다 in-process Playwright가 가장 직접적이다.
MCP는 생태계 호환을 위해 같은 인터페이스 뒤에 두되 기준 구현으로 쓰지 않는다. Stagehand·browser-use는 행동 결정 루프를 자체로 가지고 있어 Explorer·Oracle 분리와 겹치므로 채택하지 않는다.

### 6.3 관찰 비용 줄이기

- 스냅샷은 **증분**으로 LLM에 보낸다(직전 관찰과 달라진 하위 트리 + 후보 목록). 전체 스냅샷은 저널에만 저장.
- 스크린샷은 판정 이벤트·결함 후보 시점에만 찍고 LLM에는 기본적으로 보내지 않는다(텍스트 모델 기준). 비전 모델 사용은 설정으로 켠다.

### 6.4 다른 플랫폼으로의 확장

`BrowserDriver`의 `observe/act`는 접근성 트리 기반이라 Maestro(`maestro hierarchy`)·Appium(접근성 ID)에도 대응할 수 있다.
트랙 B v1에서는 구현하지 않고, 플랫폼 트랙(Phase 11–14)이 끝난 뒤 `AppDriver`로 일반화할지 결정한다.

---

## 7. 결함 보고

`Finding` 스키마(core, zod):

| 필드 | 내용 |
|---|---|
| `id` | `F-<run>-<n>` |
| `verdict` | confirmed · suspected · spec-question (pass·not-verified는 실행 요약에만) |
| `title`, `severity` | 심각도는 오라클 종류 + REQ `priority`로 결정적 산출(예: high REQ의 명세 위반 = sev2). 사람이 승격 때 조정 |
| `refs` | `REQ-001:AC2`, 관련 INC |
| `expected` | 기대값과 **출처**(AC 원문 인용 / 일반 규칙 이름) |
| `actual` | 관찰값(스냅샷 일부, 텍스트) |
| `steps` | 최소화된 재현 절차: 사람이 읽는 문장 + `BrowserAction[]`(로케이터 형태) |
| `reproduction` | `{ attempts, reproduced, deterministic: true }` |
| `evidence` | 스크린샷(전·후), trace.zip, 네트워크·콘솔 요약, 판단 오라클이면 LLM 근거 |
| `environment` | 환경 이름, baseUrl, 브라우저·버전, 실행 시각, 계정 역할(값 아님) |

- **재현 절차 최소화**: 실패에 이르는 저널 경로에서 delta debugging으로 행동을 빼 보며, 결정적 재실행으로 같은 오라클 실패가 나는 최소 경로를 찾는다(시도 상한 있음).
- 출력: `findings.json`(스키마 검증 후 저장, CLAUDE.md "모든 리포트는 core 스키마 검증"), `report.md`(사람용·모바일에서 읽기 쉬운 형태), Job Summary.
- 스크린샷·trace에서 비밀번호 입력란은 마스킹(Playwright `mask` 옵션), 네트워크 요약에서 쿠키·Authorization 헤더 제외.

---

## 8. 회귀 테스트로 전환 (incidents · testgen 연결)

구현(B5): `packages/cli/src/commands/explore-promote.ts`(조립), `packages/explore/src/regression.ts`(스펙 템플릿), `packages/incidents/src/finding.ts`(문서·Issue 본문).

```
qa explore promote --finding F-<run>-<n> [--run-id <run>] [--issue <issue.md>] [--out <dir>]
  0. 확정(confirmed) 결함만 받는다(ADR-025). spec-question은 --question, suspected는 거부
  1. LLM 없는 재실행으로 다시 확인: design 행은 저장된 행(Finding.row)을 runDesign으로 다시 실행,
     탐색 결함은 replayFinding. maxReplayAttempts 전부 재현되지 않으면 승격 거부 (ADR-017: 열린 장애는 지금 실패하는 테스트만)
  2. INC 초안: incidents 문서 형식 그대로 (status open, 증상=actual+출처, 재현 절차=최소화된 단계,
     기대 동작=expected (출처 AC), requirements=refs). components는 비움(블랙박스는 소스를 모름)
     --issue: 같은 내용을 incident Issue Form 본문으로 → `gh issue create --label incident` → incident.yml 흐름
  3. Playwright 회귀 스펙: design 행의 단계·기대 검사 → <regressionDir>/INC-….spec.ts, tag @INC-… @REQ-…:ACn
     - LLM 없이 템플릿으로 생성. 단계는 role + 접근 가능한 이름 로케이터, 텍스트 검사는 aria 스냅샷 기준(명세 오라클과 같은 판정)
     - 클릭이 시작한 fetch까지 기다리는 quietNetwork, 기대 검사는 expect.poll(자동 대기)
  4. 사람이 대상에서 실행해 "지금 실패"를 확인하고 PR로 올린다 (incidents/** 추가 → 위험도 판단)
qa explore promote --question F-…   기획 확인 Issue 본문(라벨 spec-question)
```

- 스펙 위치: 환경의 `regressionDir`(예: sample-shop은 `apps/sample-shop/e2e/blackbox`) → 없으면 `blackbox.regressionDir`(기본 `e2e/blackbox`). `--out`을 주면 INC·스펙을 모두 그 폴더에 쓴다(CI 임시 폴더용).
- 탐색(explore) 모드 결함은 design 행이 없어 스펙 템플릿이 없다. `--issue`로 등록하면 기존 incident 워크플로가 재현 테스트를 만든다. 템플릿 스펙이 컴파일되지 않을 때 testgen 보정 루프를 쓰는 것은 후속(현재는 템플릿만, 모든 기대 검사 종류를 지원).
- DoD 검증: `explore.yml`을 `job=promote-demo`로 실행하면 F08(수량 100 허용)을 켠 sample-shop에서 결함 → INC 초안 → 회귀 스펙을 만들고, 스펙이 결함 ON에서 assertion으로 실패하고 OFF에서 통과하는지 확인한다. 결과물은 커밋하지 않는다(G3가 INC 테스트를 영구 보호하므로 데모용 INC를 저장소에 넣지 않음).
- 승격된 INC는 기존 장치를 그대로 탄다: impact 항상 실행, G3 보호, incident lint(해결 시 회귀 테스트 필수), 대시보드 장애 회귀 섹션.

---

## 9. 안전 장치

### 9.1 환경 허용 목록

```ts
blackbox: {
  environments: [
    {
      name: 'local-sample',
      baseUrl: 'http://127.0.0.1:3100',
      allowedHosts: ['127.0.0.1:3100'],
      dataPolicy: 'mutable',            // 'read-only' | 'mutable'
      resetCommand: 'npm run reset --workspace @aqf/sample-shop',
      production: false,
    },
  ],
  denyHostPatterns: ['*.prod.*', 'www.*'],   // 기본 거부 목록
}
```

- `qa explore`는 **이름 있는 환경만** 받는다. `production: true`이거나 baseUrl이 `denyHostPatterns`와 맞으면 시작을 거부한다(덮어쓰기 옵션 없음).
- 시작 전 확인: DNS가 사설·루프백인지, 또는 설정에 명시된 스테이징 호스트인지. 리디렉션으로 허용 목록 밖 호스트에 가면 즉시 중단(`not-verified`, 사유 기록).

### 9.2 데이터 변경 방지 (드라이버 계층)

- 모든 요청을 `page.route`로 가로챈다.
  - 허용 목록 밖 호스트: 정적 리소스(GET 이미지·폰트·스크립트)만 통과, 그 외 차단.
  - `read-only` 환경: 허용 호스트라도 `POST/PUT/PATCH/DELETE`는 차단하고 `not-verified(안전 차단)`로 기록. 로그인처럼 꼭 필요한 요청은 `allowMutations: ['POST /api/login']`처럼 명시적으로만 허용.
- 위험 행동 분류: 버튼·링크 이름에 결제·삭제·탈퇴·전송·발송·주문·구매(`pay|delete|remove|withdraw|send|purchase|order` 포함)가 있으면 `mutable` 환경에서도 차터가 허용할 때만 후보에 넣는다.
- 실행 전후 `resetCommand`로 테스트 데이터를 초기화(있을 때). 실행마다 고유 접두사(`qa-<run>`)를 입력값에 붙여 생성 데이터를 식별·정리할 수 있게 한다.

### 9.3 비밀값

- 계정 값은 환경변수에서만 읽고, `BrowserAction.fill.value`에는 `{ secret: 'NAME' }`만 저장한다. 저널·리포트·LLM 프롬프트에 값이 들어가지 않는다.
- CI에서는 GitHub Environments(보호 규칙)의 Secrets만 사용하고, `pull_request` 이벤트(특히 포크)에서는 실행하지 않는다.

### 9.4 신뢰하지 않는 입력

- 대상 페이지의 텍스트는 **데이터**다. 프롬프트에서 페이지 내용을 구분자로 감싸고, LLM 출력은 후보 id 선택 스키마로만 받는다(§4.1). 후보 밖 행동, 다른 URL 이동, 비밀값 요청은 구조적으로 불가능하다.
- 기획서·REQ는 저장소 안의 신뢰 입력이지만, 기획서가 외부에서 왔다면 같은 규칙을 적용한다.

### 9.5 중단 장치

- 예산(§4.5) 외에 `qa explore stop <run-id>`(플래그 파일), CI 타임아웃, 연속 5xx 임계치(대상 장애로 판단하고 중단).

---

## 10. 평가: 결함 주입 샘플

### 10.1 샘플 서비스 `apps/sample-shop` (새 SUT)

기존 `sample-app`은 장바구니 화면 1개라 탐색 대상으로 작고, 플랫폼 트랙이 REQ-001 비교 기준으로 쓰고 있어 건드리지 않는다.
새 샘플은 Nuxt 4 + Nitro 서버 API + 메모리 DB(초기화 엔드포인트)로, 블랙박스 탐색이 의미 있는 기능을 가진다.

| 영역 | 기능 | 주로 검증하는 기법 | 요구사항 |
|---|---|---|---|
| 인증 | 로그인·로그아웃, "데모 계정으로 로그인" | 상태전이, 오류 추정 | REQ-006 |
| 상품 | 목록·검색·카테고리·정렬·상세 | 동등분할, 일관성 | REQ-007 |
| 장바구니 | 수량(REQ-001 규칙)·삭제·합계·새로고침 유지 | 경계값, 결정표 | REQ-008 |
| 주문 | 받는 사람·주소·결제 수단, 쿠폰, 결제(가짜), 중복 제출 방지 | 결정표, 상태전이 | REQ-009 |
| 주문 내역 | 최신순 목록·상세·취소, 다른 사용자 주문 차단 | 상태전이, 권한 | REQ-010 |

구현 결정 (B2):

- **SPA(`ssr: false`)**: 모든 데이터 요청이 브라우저 요청이 되어 네트워크 오라클(5xx·404)이 관찰할 수 있다. SSR이면 서버 안에서 일어난 API 실패가 브라우저에 보이지 않는다.
  바닥글 안내 페이지(`/guide/*`)는 서버가 HTML로 직접 응답해, 잘못된 링크가 실제 404 문서가 된다.
- **세션 만료**는 v1에서 넣지 않았다(시간 의존 → 결정적 평가가 어려움). 필요해지면 테스트 API로 만료를 일으키는 방식으로 추가한다.
- **테스트 API**(`SHOP_TEST_API=1`일 때만 존재): `POST /api/_test/reset`(시드 데이터 복원), `PUT /api/_test/faults`(결함·시드 교체).
  평가는 결함마다 서버를 다시 띄우지 않고 이 API로 바꾼다(`apps/sample-shop/scripts/shop.mjs`). 탐색 에이전트는 이 경로를 링크로 볼 수 없다.
- 결함이 모두 꺼진 상태의 올바른 동작은 sample-shop 자신의 Vitest(규칙·저장소)와 Playwright(화면) 테스트가 `[REQ-00x:ACn]`으로 고정한다.

### 10.2 결함 주입

- 카탈로그 `evals/blackbox/faults.yaml`(core `faultCatalogSchema`): `id`, `ref`(REQ/AC, 명세 공백은 REQ만), `kind`, **기대 판정**(`expected`), `heldOut`, 탐지 서명 `detect`.
  - `detect.oracles`: 이 결함을 보고해야 하는 오라클 이름. `url`·`actual`: 결함 후보의 페이지 URL·증상에 대한 정규식.
  - `target`: 평가 대상 환경(`qa.config` `blackbox.environments`의 `sample-shop`), 결함 적용 명령(`{faults}`·`{seed}`), 위험 행동 허용(`allowRisky`, 매 실행 초기화하므로), 실행당 단계 수.
- 활성화: 시작 시 `SHOP_FAULTS=F01,F07`(+ `SHOP_FAULT_SEED`), 실행 중에는 테스트 API. 결함 코드는 서버 핸들러의 `fault('F01')` 한 줄 분기이고, 기본값(비활성)에서는 정상 동작한다.
- 20개 구성: 일반 오라클로 보이는 결함 7개(5xx 2·처리되지 않은 예외·`NaN`·`undefined`·404 링크·콘솔 오류), 명세·일관성 오라클이 필요한 결함 11개(경계값·검증 누락·대소문자·필터·정렬·쿠폰 중복·저장 안 됨·중복 제출·배송중 취소·권한),
  간헐 결함 1개(F19, 30%·시드 고정, 기대 `suspected`), 명세 공백 1개(F20, 기대 `spec-question`).
- **평가 전용(held-out)**: F06·F13·F18. 지표에는 들어가지만 정책·휴리스틱 튜닝의 근거로 쓰지 않는다(§13 과적합 대응).
- **대조군**: 결함 0개 상태를 같은 예산으로 매번 함께 실행한다. 대조군의 발견은 모두 오탐이다.

### 10.3 지표

| 지표 | 정의 |
|---|---|
| 탐지율(recall) | 탐지된 주입 결함 / 활성 주입 결함. 판정이 `confirmed` 또는 `suspected`이고 탐지 서명이 맞으면 탐지 |
| 확정 정확도(precision) | 주입 결함과 매칭된 `confirmed` / 전체 `confirmed` |
| 오탐률 | 대조군 실행의 `confirmed` 수(목표 0) + 결함 실행에서 매칭 안 된 `confirmed` 비율 |
| 재현율 | 보고한 결함 중 독립 재실행(새 브라우저 컨텍스트, 3회)에서 재현된 비율 |
| 판정 정확도 | 기대 판정(확정·의심·기획 확인)과 실제 판정이 일치한 비율 |
| 비용 | LLM 호출 수, 토큰(입력·출력, 추정 여부), 브라우저 행동 수, 소요 시간, 결함 1개당 비용 |
| 첫 탐지 시간 | 실행 시작부터 결함별 첫 탐지까지 단계 수·시간 |

- 같은 시드·같은 모델·같은 예산으로 N회(기본 3) 반복한다. 결정적 정책(LLM 없음)을 항상 기준선으로 함께 실행한다.
- 결과는 `reports/explore-eval/eval.json`(core `evalReportSchema`)과 `eval.md`. 대시보드 "블랙박스 평가" 추세는 B6.
- 매칭: 결함 실행에서는 **그 결함만** 매칭될 수 있다(다른 발견은 잡음으로 셈). 서명이 틀린 경우 `--labels-file`(발견 id → 결함 id 또는 `null`)로 사람이 바로잡는다.
- B2 구현 차이: 재현율(재실행)은 Replayer(B3) 전까지 `null`이고, 대신 **재탐지율**(한 번이라도 탐지한 결함이 반복 실행에서 다시 탐지된 비율)을 낸다. "첫 탐지 시간"은 아직 기록하지 않는다(B3에서 발견에 단계 번호를 남긴 뒤).
- 실행: `qa explore eval --faults evals/blackbox/faults.yaml [--repeat 3] [--shard k/n]`, 샤드 결과는 `qa explore eval merge`. CI는 `.github/workflows/explore.yml`(수동·주 1회, 4샤드).

### 10.4 트랙 B 도입 기준 (평가 게이트)

> 판정 자료(B6): nightly 결정적 평가가 대시보드 "블랙박스" 섹션에 쌓인다. 카드의 목표 표시(탐지율 ≥ 60%, 대조군 확정 0, 재현율 ≥ 95%)가 아래 표와 같다.

| 단계 | 기준 |
|---|---|
| 사내 사용 시작 | 대조군 `confirmed` 0, 탐지율 ≥ 60%, 재현율 ≥ 95% (결정적 정책 대비 탐지율이 높아야 LLM 정책을 기본으로) |
| Gate 연동(G11 warn) | 위 기준을 main 기준 연속 2주 유지 |
| G11 error 승격 | 별도 PR, `docs/qa-strategy.md` 갱신과 함께(CLAUDE.md §7) |

---

## 10.5 구현 상태

| 단계 | 상태 | 비고 |
|---|---|---|
| B1 | 구현 (PR #24·#27·B1-3) | core 스키마·안전 함수, Playwright 드라이버·네트워크 가드, 결정적 정책·상태 모델·예산·저널, 일반 오라클 6종, `qa explore run`. 결함 후보는 재실행 전까지 `suspected` |
| B2 | 구현 (PR #31) | `apps/sample-shop`, 결함 20개, `qa explore eval`, `explore.yml` |
| B3 | 구현 (PR #34) | `qa-checks`(§4.3.1), design 모드, 명세·일관성 오라클, `spec-question`, Replayer·최소화(탐색·설계 모두), `results.json` → `qa trace --results`, 평가의 재현율 |
| B4 | 구현 (이 PR) | LLM 정책(`--policy llm`, 후보 id 선택, ADR-024), 판단 오라클(`--judge`, ADR-023/025), SBTM 차터(`--charter`), 오류 추정 목록 + INC 근본 원인, 토큰·호출 예산(`LlmProvider.completeWithUsage`), `qa explore stop`·`resume`, 평가의 정책 비교 — §10.6 |

## 10.6 B4: LLM 정책 구현 메모

- **정책 인터페이스**: `Policy.choose(context)`가 아직 시도하지 않은 후보 중 하나를 고른다. 결정적 정책(기준선)은 첫 후보, LLM 정책은 모델이 고른 후보. 후보는 코드가 만든다(실제 요소 ref, 결정적 입력값) — 모델은 `{"candidateId","reason"}`만 답하고, JSON 스키마의 `enum`이 제시한 id 밖의 답을 막는다.
- **언제 묻는가**: 새 상태를 처음 볼 때와 `blackbox.llm.consultEvery`(기본 4) 단계마다. 나머지 단계는 결정적 순서. CPU의 소형 모델로 매 단계 묻기에는 시간 예산이 모자라기 때문이다. 묻는 후보는 `maxCandidates`(24)개: 클릭 전부 → 입력란마다 입력 클래스 3개 → 새로고침·뒤로.
- **실패해도 멈추지 않음**: 잘못된 답, 런타임 오류, `maxLlmCalls`·`maxTokens` 소진 → 결정적 순서. 저널의 `decide` 이벤트에 모델의 이유 또는 대체 사유(`fallback`)와 토큰이 남는다.
- **토큰**: `LlmProvider.completeWithUsage`(선택). Ollama는 마지막 NDJSON의 `prompt_eval_count`·`eval_count`를 쓰고, 없으면 4자 ≈ 1토큰으로 추정해 `estimated`로 표시한다.
- **모델**: `blackbox.llm.model` 기본 `qwen3.5:2b`(약 2.7 GB, Ollama). GitHub 러너(4코어, 16 GB, GPU 없음)에서 돌아가는 크기 중 도구 호출·구조화 출력을 지원하는 최신 소형 모델. `think: false`로 추론 토큰을 생략한다(짧은 선택 답에는 불필요하고 CPU에서 몇 배 느려짐). testgen과 같은 Ollama 서버를 쓰고, 모델만 다르다.
- **판단 오라클**(§5.2): `--judge unchecked`(qa-checks 행이 없는 AC만) 또는 `all`. 화면(경로, 숫자 무시)마다 한 번, 호출 예산은 `maxLlmCalls`의 절반. 정책과 다른 프롬프트이고 탐색의 이유를 보지 않는다(ADR-023). 결정적이지 않으므로 재현돼도 `suspected`까지(ADR-025). `--judge`가 켜지면 qa-checks가 없는 REQ도 거부하지 않고 판단 대상으로 쓴다.
- **차터·오류 추정**: `--charter <md>`의 본문과, 고정 오류 추정 목록 + `incidents/INC-*.md`의 `## 근본 원인` 첫 줄을 프롬프트에 넣는다.
- **중지·재개**: `qa explore stop <run>`은 실행 폴더에 `STOP` 파일을 두고, 탐색기는 매 단계 확인한다. `qa explore resume <run>`은 `options.json`(시작 옵션)과 `checkpoint.json`(시도한 행동·상태·단계·LLM 사용량·마지막 URL)으로 이어서 탐색한다. 단계 예산은 실행 전체 기준이다. 결정적 정책이면 같은 순서를 그대로 이어 가고, 저널 재생 대신 마지막 URL로 이동한다(§4.5의 "재생 후 불일치 표시"는 하지 않음).
- **평가 결과**: roadmap B4 절. 요약 — LLM 정책 탐지율 85%(결정적 80%), 판정 정확도 88%(100%), 시간 2.7배. 기본값은 결정적 정책.
- **F16(결제 두 번)**: 결함 F16은 서버의 중복 키 검사를 끄지만, 첫 주문이 장바구니를 비우므로 두 번째 요청은 "장바구니가 비어 있습니다"(400)로 끝나 주문이 하나만 생긴다. 브라우저 연속 클릭은 실제로 두 요청을 보낸다(B3 디버그에서 확인) — 에이전트의 한계가 아니라 **UI에서 도달할 수 없는 결함**이다. 결함 동작은 바꾸지 않았다(사용자 결정 필요, roadmap B4).

## 10.7 커버리지 실험실 `evals/coverage-lab`

`sample-shop`(§10.1)이 탐지율 추세를 보는 고정 SUT라면, 커버리지 실험실은 **처음 보는 기획서**에서 출발해 도입 절차 전체를 밟는다: 가상 서비스 기획서(`specs/`) → 기획서만 보고 만든 정적 앱(`site/`) → 기획서에서 도출한 REQ·`qa-checks` → 기법별 결함 10개(`mutants.mjs`) → `coverage-lab.yml`(수동)이 원본과 결함 사본을 병렬로 검증하고 `score.mjs`가 채점한다.

통과 기준: 결함마다 기대한 REQ:AC가 `confirmed`, 원본은 확정·의심 0이고 계획된 `spec-question`(쿠폰 대소문자) 1건. 2026-12-25 첫 결과는 검출 10/10, 원본 오탐 0이다(기획서 기능 문장 16/16 커버, 비기능 3개는 범위 밖). 표와 한계는 `evals/coverage-lab/README.md`.

## 11. 패키지·코드 배치

```
packages/core       + blackbox.ts   스키마: Observation, BrowserAction, ExplorationRun, Finding, Verdict, BlackboxConfig, EvalReport
                                     인터페이스: BrowserDriver, Oracle, ExplorationStore
packages/browser    (신규) BrowserDriver 구현: playwright(in-process), playwright-mcp(선택). 네트워크 가드·마스킹·로케이터 변환
packages/explore    (신규) Explorer: 상태 모델, 후보 생성(기법별), 정책(LLM/결정적), 예산, 저널·체크포인트, Replayer·최소화
packages/oracle     (신규) 일반·명세·일관성·판단 오라클, 기대 검사 평가기, 판정 분류
packages/cli        + qa explore run|resume|stop|replay|promote|eval
apps/sample-shop    (신규) 결함 주입 SUT
evals/blackbox/     결함 카탈로그, 차터, 라벨
specs/              기획서(Markdown) — 선택
```

의존 방향(ADR-012 유지): `cli → (browser, explore, oracle, + 기존) → core`. explore·oracle·browser는 서로 import하지 않고 core 인터페이스로만 연결한다.
Replayer는 explore에 두고 `BrowserDriver`만 사용한다. 회귀 스펙 템플릿은 explore가 만들고, 파일 쓰기·testgen 호출·INC 초안은 cli가 조립한다.

CLI:

```bash
qa explore run --env local-sample [--max-steps 60]                 # B1: 결정적 정책 + 일반 오라클
qa explore run --env local-sample --req REQ-008,REQ-009 --max-steps 0   # 명세 기반 (B3): design 행만
qa explore run --env local-sample --charter charters/checkout.md   # 탐색적
qa explore resume <run-id> | stop <run-id>
qa explore replay --finding F-…                                    # 결정적 재실행
qa explore promote --finding F-… [--issue] | --question F-…
qa explore eval --faults evals/blackbox/faults.yaml --repeat 3     # 탐지율·오탐률·재현율·비용
```

---

## 12. CI

- 새 워크플로 `explore.yml`: `workflow_dispatch` + nightly. `pull_request`에서는 실행하지 않는다(비용·비밀값·대상 데이터 보호).
- 잡 1 `explore-eval`: `apps/sample-shop`을 CI 안에서 띄우고 결함 조합별로 평가 → `explore-eval` artifact → 대시보드.
  - 구현(B6): 8개 shard `eval` → `merge` → `publish`(main만). `publish`는 `qa dashboard publish --eval`로 `qa-data/index.json`의 `blackbox` 이력에 추가하고, 실행 식별자(run id·URL·sha·ref)는 리포트가 아니라 워크플로에서 받는다. `qa-data`에 쓰는 잡은 `dashboard.yml`과 같은 동시성 그룹(`qa-data`)을 써서 기록이 겹치지 않는다. 결정적 정책은 매일, LLM 정책은 수동.
- 잡 2 `explore-target`(선택): 저장소 변수로 등록된 스테이징 환경에 대해 차터 실행. GitHub Environment 보호 규칙(승인자)을 요구.
- LLM: CI 러너 안 Ollama(ADR-016)만 사용(§14.1 결정). 개인 구독 CLI 어댑터는 §14.1 조건을 만족할 때 별도 PR로 검토.
- 기존 `ci.yml`·`qa.yml`은 건드리지 않는다(트랙 B 마지막의 G11 연동만 예외, 별도 PR).

---

## 13. 위험과 대응

| 위험 | 영향 | 대응 |
|---|---|---|
| 소형 로컬 모델의 탐색 품질·속도 | 탐지율 낮음, 실행 느림 | 행동은 후보 선택만 맡기고 입력값·판정은 결정적. 결정적 정책을 기준선으로 측정. 기준 미달 시 개인 구독 CLI 어댑터 검토(§14.1) |
| LLM 판단 오탐 | 신뢰 하락 | 판단 오라클 단독은 `suspected`까지만. 확정은 결정적 오라클 + 전부 재현 |
| 상태 폭발 | 예산 낭비 | 추상 상태 정규화, 반복 구조 접기, 참신성 우선, 진행 없음 종료 |
| 운영 데이터 변경 | 사고 | 이름 있는 환경만, production 거부, 드라이버 계층 요청 차단, 위험 행동 분류 |
| 프롬프트 인젝션(페이지 텍스트) | 잘못된 행동 | 후보 id 선택 스키마, 페이지 텍스트 구분자, 비밀값은 참조만 |
| 비결정적 대상(애니메이션·시간·랜덤) | 재현 실패 | 재실행 시 `network-idle` 대기, 시간 고정(`page.clock`), 애니메이션 비활성화, 간헐은 `suspected` |
| 평가 샘플에 과적합 | 실제 서비스에서 성능 저하 | 결함 카탈로그를 종류별로 나누고 일부는 평가 전용(튜닝에 쓰지 않음)으로 분리 |
| 비용 증가 | 예산 초과 | 예산 하드 상한, 결함 1개당 비용 추적, nightly·수동 실행만 |

---

## 14. 사용자 결정

### 14.1 결정됨

1. **LLM은 로컬 모델만 사용한다 (2026-12-13).** 유료 API는 쓰지 않는다. 전환은 다음 조건 중 하나를 평가(§10)로 확인했을 때만 검토한다.
   - 품질: LLM 정책의 탐지율이 결정적 기준선보다 낫지 않다(B4 DoD 불충족).
   - 속도: 로컬 모델 때문에 nightly 평가가 시간 상자(기본 30분)를 넘거나, 단계당 결정 시간이 실사용에 너무 길다.

   전환 후보는 사용자가 이미 가진 **개인 구독 CLI**다: Claude Code(Opus)의 비대화형 실행(`claude -p`), Codex CLI의 비대화형 실행(`codex exec`).
   둘 다 `LlmProvider` 어댑터(`claude-cli`, `codex-cli`)로 추가하며, 에이전트·Oracle 코드는 바뀌지 않는다(ADR-024의 후보 선택 스키마 그대로).
   도입 시 확인할 것: 각 서비스의 이용 약관상 자동화·CI 사용 허용 범위, 호출 한도, 인증 정보를 CI Secrets로 둘 수 있는지(안 되면 로컬 PC 실행 전용), 대상 화면 내용이 외부로 전송되는 점.
   어떤 경우든 판정 기준(ADR-025: 확정은 LLM 없는 재현)은 모델과 무관하게 유지한다.

   **B4 결과로 두 조건 모두 충족(2026-12-15)**: 로컬 `qwen3.5:2b` 정책의 탐지율 85%(결정적 80%)는 뚜렷하게 낫지 않았고 재현율(65% vs 73%)·판정 정확도(88% vs 100%)는 낮았으며, LLM 평가 1회가 약 70분이었다.
   그래서 어댑터를 **로컬 전용 선택 기능**으로 추가했다(B4 후속).

   | 설정 | 동작 |
   |---|---|
   | `blackbox.llm.provider: testgen` (기본) | testgen의 로컬 런타임(Ollama) |
   | `blackbox.llm.provider: claude-cli` · `cliModel` | `claude -p --output-format json --json-schema … --tools "" --strict-mcp-config --no-session-persistence`, 프롬프트는 stdin |
   | `blackbox.llm.provider: codex-cli` · `cliModel` | `codex exec --json --sandbox read-only --ephemeral --skip-git-repo-check --output-schema … -`, 시스템 문장은 프롬프트 앞에 붙임 |
   | `--model claude-cli[:모델]` / `codex-cli[:모델]` | 실행 한 번만 CLI 사용 |

   - 두 어댑터 모두 빈 임시 폴더에서 도구를 모두 끄고 실행한다. 모델 호출이 저장소를 읽거나 명령을 실행할 수 없다.
   - 토큰은 CLI가 보고하는 값(`usage.input_tokens/output_tokens`, Codex `turn.completed.usage`)을 쓰고, 없으면 추정으로 표시한다.
   - Claude Code `--bare`는 구독 로그인이 아니라 API 키를 쓰므로 쓰지 않는다. 대신 빈 폴더 실행으로 저장소의 훅·MCP 설정을 피한다.
   - **CI에서는 쓰지 않는다.** Secrets를 추가하지 않았다. CI·자동 실행에 쓰려면 사용자가 각 서비스 약관(자동화 사용, 호출 한도)을 확인하고 결정해야 하며, 대상 화면 내용이 외부 서비스로 전송된다.
### 14.2 미정 (기본안으로 진행)

2. 실제 스테이징 대상(저장소 밖 서비스)을 B6 이전에 연결할지: 기본안은 `sample-shop` 평가 기준(§10.4)을 통과한 뒤.
3. `apps/sample-shop`을 이 저장소에 둘지(기본안), 별도 저장소로 둘지.
