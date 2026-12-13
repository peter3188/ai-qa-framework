// Fault-injected sample shop: the System Under Test of the black-box evaluation (docs/blackbox-qa.md §10).
// Not a product. Rendered on the client only (SPA), so every data request is a browser request the
// network oracles can observe; the API runs in the same Nitro server with an in-memory store.
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  ssr: false,
  typescript: { strict: true },
  app: {
    head: {
      htmlAttrs: { lang: 'ko' },
      title: 'AQF 샘플 상점',
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },
})
