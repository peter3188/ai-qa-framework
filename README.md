# ai-qa-framework

요구사항 기반 테스트 설계, Git Diff 기반 변경 영향 분석, AI 테스트 생성, Unit/E2E 자동 실행,
Mutation Testing, Quality Gate, 운영 장애 기반 회귀 테스트, 통합 QA 대시보드를 묶는
재사용 가능한 QA 자동화 프레임워크입니다.

- Stack: Nuxt 4 · Vue 3 · TypeScript · Node.js 24 LTS(22 병행) · Vitest 4 · Playwright · StrykerJS · GitHub Actions · npm
- QA 대시보드: https://peter3188.github.io/ai-qa-framework/
- 다른 저장소에서 쓰기: [`docs/adoption.md`](docs/adoption.md) (CLI `@peter3188/aqf` v0.1.0, 재사용 워크플로 `qa.yml`)

## 진행 상태 (2026-12-13)

| 구분 | 상태 |
|---|---|
| Phase 0–10 | 완료: 요구사항·추적성, 변경 영향 분석, Quality Gate G0–G10, Mutation, 로컬 LLM 테스트 생성, 장애 회귀, 대시보드, CLI 배포, 위험도 기반 자동 머지, 멀티 플랫폼 결과 어댑터 |
| 트랙 A (플랫폼 확장) | Android(11)·iOS(12)·Electron·React Native(14) 완료, Unity(13) 보류(계정 없음) |
| 트랙 B (Autonomous Black-box QA) | B0 설계·B1 브라우저 기반·안전 완료 → B2 결함 주입 평가 샘플(`apps/sample-shop`, `qa explore eval`) 완료 → B3 명세 기반 테스트(요구사항의 `qa-checks`, LLM 없는 재실행으로 결함 확정)·B5 결함 → 장애 초안·회귀 스펙(`qa explore promote`) 완료 → B4 로컬 LLM 탐색 정책(`--policy llm`, 탐지율 85% vs 결정적 80%, 기본값은 결정적) 완료 → B6 운영 연동(nightly 평가 기록·대시보드 블랙박스 섹션·G11/G12 warn) 진행 중. 소스 없이 URL·요구사항·테스트 계정으로 브라우저를 조작하며 기능·탐색 테스트를 하는 에이전트 |

자세한 진행 상태는 [`docs/roadmap.md`](docs/roadmap.md)의 "한눈에 보기" 표가 기준입니다.

## 문서

- 아키텍처·ADR: [`docs/architecture.md`](docs/architecture.md)
- QA 전략·CI/CD·Quality Gate: [`docs/qa-strategy.md`](docs/qa-strategy.md)
- AI 테스트 생성: [`docs/testgen.md`](docs/testgen.md)
- 멀티 플랫폼: [`docs/multiplatform.md`](docs/multiplatform.md)
- Autonomous Black-box QA: [`docs/blackbox-qa.md`](docs/blackbox-qa.md)
- 기여 규칙(사람·AI 공통): [`CLAUDE.md`](CLAUDE.md)
