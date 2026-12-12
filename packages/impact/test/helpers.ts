import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ChangedFile, GitClient } from '@aqf/core'

/** Writes `files` (repository-relative path → content) into a new temporary directory. */
export async function createRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'aqf-impact-'))
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

export const removeRepo = (root: string) => rm(root, { recursive: true, force: true })

/** GitClient that returns a fixed list of changes. */
export const fakeGit = (changed: ChangedFile[], diff = ''): GitClient => ({
  changedFiles: async () => changed,
  unifiedDiff: async () => diff,
})

export const modified = (...paths: string[]): ChangedFile[] =>
  paths.map((path) => ({ path, status: 'modified' }))

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/**
 * A small monorepo: `packages/lib` (plain TS) and `apps/web` (Nuxt) with unit tests,
 * E2E specs and generated Nuxt type files.
 */
export const FIXTURE: Record<string, string> = {
  'package.json': json({ private: true, workspaces: ['packages/*', 'apps/*'] }),

  'packages/lib/package.json': json({ name: '@x/lib', exports: { '.': './src/index.ts' } }),
  'packages/lib/src/index.ts': "export { add } from './math.ts'\n",
  'packages/lib/src/math.ts': 'export const add = (a: number, b: number) => a + b\n',
  'packages/lib/test/math.test.ts': "import { add } from '../src/index.ts'\nadd(1, 2)\n",

  'apps/web/package.json': json({ name: '@x/web' }),
  'apps/web/nuxt.config.ts': 'export default defineNuxtConfig({})\n',
  'apps/web/.nuxt/imports.d.ts': [
    "export { useState } from '#app/composables/state';",
    "export { sum } from '../app/utils/price';",
    "export { useTotal } from '../app/composables/useTotal';",
  ].join('\n'),
  'apps/web/.nuxt/components.d.ts': [
    'export const PriceTag: typeof import("../app/components/PriceTag.vue")[\'default\']',
    'export const NuxtPage: typeof import("../../../node_modules/nuxt/dist/pages/runtime/page")[\'default\']',
  ].join('\n'),
  'apps/web/.nuxt/tsconfig.app.json': json({
    compilerOptions: {
      paths: { '~': ['../app'], '~/*': ['../app/*'], '#imports': ['./imports'] },
    },
  }),
  'apps/web/app/app.vue': '<template><NuxtPage /></template>\n',
  'apps/web/app/utils/price.ts':
    'export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)\n',
  'apps/web/app/utils/unmapped.ts': 'export const unused = 1\n',
  // Uses `sum` without importing it (Nuxt auto-import) and a workspace package.
  'apps/web/app/composables/useTotal.ts':
    "import { add } from '@x/lib'\nexport const useTotal = () => add(sum([1, 2]), 0)\n",
  'apps/web/app/components/PriceTag.vue':
    '<script setup lang="ts">\nimport { sum } from \'~/utils/price\'\n</script>\n<template><span>{{ sum([1]) }}</span></template>\n',
  'apps/web/app/pages/index.vue':
    '<script setup lang="ts">\nconst total = useTotal()\n</script>\n<template><main><PriceTag />{{ total }}</main></template>\n',
  'apps/web/app/pages/about.vue': '<template><p>about</p></template>\n',
  'apps/web/app/layouts/default.vue': '<template><slot /></template>\n',
  'apps/web/test/unit/price.test.ts': "import { sum } from '../../app/utils/price'\nsum([])\n",
  'apps/web/test/nuxt/useTotal.test.ts':
    "import { useTotal } from '../../app/composables/useTotal'\nuseTotal()\n",
  'apps/web/test/nuxt/PriceTag.test.ts':
    "import PriceTag from '../../app/components/PriceTag.vue'\nvoid PriceTag\n",
  'apps/web/test/fixtures/data.json': '{}\n',
  'apps/web/e2e/home.spec.ts': "test('home', { tag: ['@REQ-001:AC1'] }, async () => {})\n",
  'apps/web/e2e/about.spec.ts': "test('about', { tag: '@REQ-002' }, async () => {})\n",
}

export const REQUIREMENTS = [
  {
    id: 'REQ-001',
    components: [
      'apps/web/app/utils/price.ts',
      'apps/web/app/composables/**',
      'apps/web/app/components/**',
      'apps/web/app/pages/index.vue',
    ],
  },
  { id: 'REQ-002', components: ['apps/web/app/pages/about.vue'] },
]
