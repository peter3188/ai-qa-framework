// QA dashboard (docs/architecture.md §3.3 dashboard, ADR-018).
// Static SPA: `nuxt generate` → GitHub Pages. Data is fetched at runtime from `<baseURL>data/`,
// so new CI runs only need the data files to change. NUXT_APP_BASE_URL sets the Pages sub path.
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  ssr: false,
  modules: ['@nuxt/test-utils/module'],
  typescript: {
    strict: true,
    // @aqf/core is TypeScript source with `.ts` import specifiers (ADR-011).
    tsConfig: { compilerOptions: { allowImportingTsExtensions: true } },
  },
  app: {
    head: {
      htmlAttrs: { lang: 'ko' },
      title: 'AQF QA 대시보드',
      meta: [
        {
          name: 'description',
          content:
            'AI-QA Framework 품질 지표: Quality Gate, 추적성, 변경 영향, Mutation, 장애 회귀',
        },
        { name: 'color-scheme', content: 'light dark' },
      ],
    },
  },
})
