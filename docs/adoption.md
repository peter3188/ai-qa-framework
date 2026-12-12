# 다른 저장소에 도입하기

AI-QA Framework를 다른 저장소의 CI에 붙이는 방법입니다. 배포 구조는 `docs/architecture.md` ADR-019를 참고하세요.

- 파이프라인: 재사용 워크플로 `.github/workflows/qa.yml`
- CLI: GitHub Packages의 `@peter3188/aqf` (`qa` 명령)

## 1. 저장소 조건

| 항목 | 조건 |
|---|---|
| Node.js | 22.12 이상 (CI는 `node-version` 입력, 기본 22) |
| 구조 | **npm workspaces** 모노레포 (`"workspaces": ["packages/*", "apps/*"]` 등). workspaces가 없는 단일 패키지는 아직 지원하지 않습니다 |
| lockfile | `package-lock.json` 커밋 (`npm ci`) |
| unit | 각 워크스페이스 `test:unit` 스크립트 = `vitest run --coverage`, JSON 리포터 `reports/vitest.json`, 커버리지 `coverage/lcov.info` |
| E2E (선택) | `e2e/**/*.spec.ts`, `playwright.config.ts`에 JSON 리포터 `reports/e2e.json` |
| mutation (선택) | 워크스페이스마다 `stryker.config.json`, JSON 리포트 `reports/mutation/mutation.json` |
| Nuxt | `postinstall: nuxt prepare` (자동 import 지도를 변경 영향 분석이 읽음) |

설정 예시는 이 저장소의 `apps/sample-app`(Nuxt)과 `packages/core`(TypeScript 라이브러리)를 그대로 참고하면 됩니다.

## 2. 워크플로 추가 (한 줄 도입)

`.github/workflows/qa.yml`:

```yaml
name: qa
on:
  pull_request:
  push:
    branches: [main]
jobs:
  qa:
    uses: peter3188/ai-qa-framework/.github/workflows/qa.yml@v0.1.0
    permissions:
      contents: read
      packages: read        # GitHub Packages에서 CLI 설치 (GITHUB_TOKEN)
      pull-requests: write  # Quality Gate 코멘트
    with:
      cli-version: 0.1.0    # 워크플로 태그와 같은 버전을 권장
      # static-command: npm run lint && npm run typecheck
      # impact-mode: shadow   # 영향 분석 신뢰가 쌓이면 enforce
      # e2e: false
      # mutation: false
```

그다음 저장소 **Settings → Branches(또는 Rulesets)** 에서 `qa / quality-gate`를 필수 상태 검사로 지정합니다.

## 3. 설정 (선택)

루트에 `qa.config.mjs`(또는 `qa.config.ts`)를 두면 기본값을 바꿀 수 있습니다. 기본값과 근거는 `docs/qa-strategy.md` §5.1에 있습니다.

```js
// import 없이 객체만 내보내도 됩니다.
export default {
  trace: { testFiles: ['apps/**'] },
  impact: { unitTests: ['test/**/*.test.ts'], e2eTests: ['e2e/**/*.spec.ts'] },
}
```

검증 함수를 쓰려면 CLI 패키지를 devDependency로 설치하고 `import { defineQaConfig } from '@peter3188/aqf'`를 쓰세요(아래 4번의 `.npmrc` 필요).

요구사항 추적성과 장애 회귀를 쓰려면 이 저장소의 형식대로 `requirements/REQ-xxx.md`, `incidents/INC-YYYY-NNN.md`를 추가합니다.

- 형식 설명: `requirements/README.md`, `incidents/README.md`
- 폴더가 없으면 해당 검사는 건너뜁니다.

## 4. 로컬에서 CLI 쓰기

GitHub Packages는 공개 패키지도 설치할 때 토큰이 필요합니다. `read:packages` 권한의 personal access token(classic)을 만들고 다음을 실행하세요.

```bash
# ~/.npmrc (저장소에 커밋하지 마세요)
@peter3188:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=<토큰>
```

```bash
npm install --save-dev @peter3188/aqf@0.1.0
npx qa impact --base origin/main
npx qa run unit --mode enforce
npx qa gate --vitest packages/a/reports/vitest.json --lcov packages/a/coverage/lcov.info
```

CI에서는 워크플로가 `GITHUB_TOKEN`으로 설치하므로 토큰을 따로 만들 필요가 없습니다.

## 5. 결과

- PR 코멘트: Quality Gate 표 (`<!-- aqf-quality-gate -->` 코멘트 하나를 갱신)
- Job Summary: 변경 영향, 추적성, Gate
- artifact `qa-reports`
  - `reports/gate/gate.json`
  - `reports/dashboard/snapshot.json` (QA 대시보드 스냅샷. 다른 저장소용 대시보드 배포는 후속 과제)

## 6. 알려진 제한

- npm workspaces가 필요합니다. 단일 패키지 저장소는 패키지를 `packages/<name>`으로 옮기는 방법이 현재 유일합니다.
- fork PR에서는 토큰이 읽기 전용이라 PR 코멘트를 남기지 못합니다. 결과는 Job Summary에 남습니다.
- AI 테스트 생성(`qa testgen`)과 장애 워크플로(`incident.yml`)는 재사용 워크플로에 포함되지 않습니다. 필요하면 이 저장소의 워크플로를 복사해 쓰세요.
