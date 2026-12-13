import { defineConfig } from 'vite'

/**
 * Bundles the CLI and every internal package (plus zod and yaml) into plain JavaScript for
 * publishing (docs/architecture.md ADR-019). Node does not strip types inside node_modules, so the
 * published package cannot ship the TypeScript sources that this repository runs directly.
 */
export default defineConfig({
  build: {
    ssr: true,
    target: 'node22',
    outDir: 'dist',
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
    rollupOptions: {
      input: { qa: 'src/main.ts', index: 'src/public.ts' },
      // `qa explore` loads Playwright on demand; it is the adopter's dependency, never bundled.
      external: [/^@playwright\//, /^playwright(-core)?(\/|$)/],
      output: {
        format: 'es',
        entryFileNames: '[name].mjs',
        chunkFileNames: 'chunks/[name]-[hash].mjs',
      },
    },
  },
  // Bundle every dependency; only Node built-ins and Playwright stay external.
  ssr: { noExternal: true, target: 'node' },
  logLevel: 'warn',
})
