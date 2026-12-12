#!/usr/bin/env node
// Turns the Vite bundle in dist/ into a publishable package (ADR-019).
// Usage: node scripts/pack.mjs [version]   (default: version of packages/cli/package.json)
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const dist = join(root, 'dist')
const cli = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const repository = process.env.GITHUB_REPOSITORY ?? 'peter3188/ai-qa-framework'
const owner = repository.split('/')[0].toLowerCase()
const version = (process.argv[2] ?? cli.version).replace(/^v/, '')
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
  console.error(`invalid version: ${version}`)
  process.exit(1)
}

// One shebang, without flags: the bundle is plain JavaScript.
const binPath = join(dist, 'qa.mjs')
const bin = (await readFile(binPath, 'utf8')).replace(/^(#!.*\n)+/, '')
await writeFile(binPath, `#!/usr/bin/env node\n${bin}`, { mode: 0o755 })

await writeFile(
  join(dist, 'index.d.ts'),
  `/** Settings for the qa CLI. Every field is optional; see docs/qa-strategy.md §5.1 for defaults. */
export type QaConfigInput = Record<string, unknown>
/** Validates the settings and fills in defaults. */
export declare function defineQaConfig(config?: QaConfigInput): Record<string, unknown>
`,
)

const pkg = {
  name: `@${owner}/aqf`,
  version,
  description:
    'AI-QA Framework: impact-based test runs, mutation testing, Quality Gate, traceability, incidents',
  type: 'module',
  bin: { qa: './qa.mjs' },
  exports: { '.': { types: './index.d.ts', default: './index.mjs' } },
  files: ['qa.mjs', 'index.mjs', 'index.d.ts', 'chunks', 'README.md'],
  engines: { node: '>=22.12' },
  repository: { type: 'git', url: `git+https://github.com/${repository}.git` },
  homepage: `https://github.com/${repository}/blob/main/docs/adoption.md`,
  license: 'UNLICENSED',
  publishConfig: { registry: 'https://npm.pkg.github.com' },
}
await writeFile(join(dist, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
await writeFile(
  join(dist, 'README.md'),
  `# ${pkg.name}\n\n\`qa\` CLI of the AI-QA Framework. Setup: https://github.com/${repository}/blob/main/docs/adoption.md\n`,
)
console.log(`packed ${pkg.name}@${version} in ${dist}`)
