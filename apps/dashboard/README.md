# apps/dashboard — QA 대시보드

정적 SPA(Nuxt 4, `nuxt generate`)입니다. 데이터는 실행 시 `<baseURL>data/index.json`과 `data/runs/<id>.json`에서 읽습니다.
CI(`dashboard.yml`)가 `qa-data` 브랜치의 데이터를 빌드 결과에 넣어 GitHub Pages로 배포합니다. 설계는 `docs/architecture.md` ADR-018.

로컬에서 보기:

```bash
git fetch origin qa-data
mkdir -p apps/dashboard/public/data && git archive origin/qa-data | tar -x -C apps/dashboard/public/data
npm run dev --workspace @aqf/dashboard
```

`public/data/`는 git에 넣지 않습니다(.gitignore). 테스트는 `test/fixtures/data.ts`의 데이터를 씁니다(E2E는 Playwright route mock).
