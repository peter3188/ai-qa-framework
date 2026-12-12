// Sample app used as the System Under Test for the QA framework. Not a product.
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  modules: ['@nuxt/test-utils/module'],
  typescript: { strict: true },
  app: {
    head: { htmlAttrs: { lang: 'ko' }, title: 'AQF Sample Cart' },
  },
})
