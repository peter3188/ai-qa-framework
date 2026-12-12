# incidents/

운영 장애 문서(`INC-YYYY-NNN.md`)와 회귀 테스트를 연결하는 곳입니다. 절차는 `docs/qa-strategy.md` §7을 참고하세요.

> `INC-2026-001`, `INC-2026-002`는 **샘플**입니다. 흐름을 보여 주기 위한 가상의 장애입니다.

## 만드는 방법

- **권장**: GitHub Issue → "운영 장애 (Incident)" 양식 → `incident` 라벨 → 워크플로가 초안 브랜치를 만들고 Issue에 링크를 남깁니다.
- 로컬: `gh issue view 12 --json number,title,body,url > issue.json && npm run qa -- incident new --issue issue.json`

## 형식

```markdown
---
id: INC-2026-003            # 파일 이름과 같아야 함
title: 한 줄 요약
severity: sev2              # sev1 ~ sev4
status: open                # open | mitigated | resolved
occurredAt: 2026-12-12
requirements: [REQ-001]     # requirements/ 에 있어야 함
components:                 # 회귀 테스트 생성 대상 소스 (비우면 요구사항의 components)
  - apps/sample-app/app/composables/useCart.ts
issue: https://github.com/owner/repo/issues/12   # 선택
---

## 증상
## 재현 절차
## 기대 동작        ← 목록(- ...) 필수. 회귀 테스트의 기대값이 됩니다
## 근본 원인        ← resolved일 때 필수
## 재발 방지        ← resolved일 때 필수
```

`(분석 후 작성)`, `TODO`, `TBD`는 빈 값으로 취급합니다. `README.md`와 `_`로 시작하는 파일은 검사하지 않습니다.

## 회귀 테스트 규칙

- 테스트 제목(Vitest) 또는 태그(Playwright)에 `@INC-YYYY-NNN`을 붙입니다. 관련 수용 기준도 함께: `@INC-2026-001 [REQ-001:AC4] ...`
- 위치: `apps/<app>/test/regression/<ID>.test.ts` (E2E는 기존 spec에 태그로)
- 이 테스트는 변경 영향과 무관하게 **모든 PR에서 실행**되며, 삭제·skip·실패하면 Quality Gate(G3)가 막습니다.
- `status: resolved`인데 회귀 테스트가 없으면 `npm run incident:lint`가 실패합니다.
