# requirements/

요구사항 문서 폴더입니다. `npm run req:lint`로 형식을 검사하고, CI의 `trace` 잡이 테스트 결과와 연결해 추적성 매트릭스를 만듭니다.
이 파일(`README.md`)과 `_`로 시작하는 파일은 검사하지 않습니다.

## 형식

파일 이름은 `REQ-<3자리 이상 숫자>.md`이고 frontmatter의 `id`와 같아야 합니다.

```md
---
id: REQ-012
title: 장바구니 수량 변경      # 필수
priority: high                 # 필수: high | medium | low
components:                    # 선택: 관련 소스 (Phase 3 변경 영향 분석에서 사용)
  - apps/sample-app/app/composables/useCart.ts
---

## 수용 기준                  # 또는 "## Acceptance Criteria"

- AC1: 수량은 1~99 사이 정수만 허용한다
- AC2: ...
```

- 수용 기준은 `- AC<번호>: 내용` 형식, AC1부터 순서대로 번호를 붙입니다.
- 다음 `#`/`##` 제목이 나오면 수용 기준 목록이 끝난 것으로 봅니다.
- 선택: `## 블랙박스 검증` 절의 ```` ```qa-checks ```` 블록은 브라우저 블랙박스 검증 힌트입니다(`qa explore run --req`). 형식은 `docs/blackbox-qa.md` §4.3.1, 예시는 REQ-006~010.

## 테스트에서 참조하기

AC는 **명시적으로 참조한 테스트가 있을 때만** 커버된 것으로 셉니다.

| 도구 | 방법 | 예 |
|---|---|---|
| Vitest | 테스트(또는 describe) 제목 | `it('[REQ-012:AC1] 1을 허용한다', ...)` |
| Playwright | `tag` 옵션 | `test('...', { tag: ['@REQ-012:AC1'] }, ...)` |

- `[REQ-012]`처럼 AC 없이 참조하면 요구사항에는 연결되지만 AC 커버리지에는 포함되지 않습니다.
- 존재하지 않는 REQ/AC를 참조하면 CI(`qa trace --strict`)가 실패합니다.
- 추적 대상 테스트는 `qa.config.ts`의 `trace.testFiles`(기본 `apps/**`)입니다. 프레임워크 패키지 테스트는 REQ ID를 테스트 데이터로 쓰므로 제외됩니다.
