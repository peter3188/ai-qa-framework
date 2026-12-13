import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { explorationRunSchema } from '@aqf/core'
import { expect, test } from '@playwright/test'
import { exploreRun } from '../src/commands/explore.ts'

// docs/roadmap.md B1 DoD: exploration runs to the end against apps/sample-app with the real
// Playwright driver, and leaves a journal, a checkpoint, run.json and report.md behind.
test('qa explore run explores the sample app within its budget', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'aqf-explore-e2e-'))
  try {
    await writeFile(
      join(cwd, 'qa.config.mjs'),
      `export default ${JSON.stringify({
        blackbox: { environments: [{ name: 'sample-app', baseUrl: 'http://localhost:3100/' }] },
      })}\n`,
    )
    const result = await exploreRun({ cwd, env: 'sample-app', runId: 'e2e', maxSteps: 60 })
    expect(result.exitCode, result.stdout).toBe(0)

    const dir = join(cwd, '.qa/explore/e2e')
    const run = explorationRunSchema.parse(
      JSON.parse(await readFile(join(dir, 'run.json'), 'utf8')),
    )
    expect(['no-candidates', 'no-progress', 'max-steps']).toContain(run.stopReason)
    expect(run.usage.steps).toBeGreaterThan(5)
    expect(run.coverage.transitions).toBeGreaterThan(5)
    // Nothing is confirmed before replay exists (ADR-025), and the clean sample app has no
    // server errors or uncaught exceptions.
    expect(run.verdicts.confirmed).toBe(0)
    expect(
      run.findings.filter((f) => ['http-5xx', 'uncaught-exception'].includes(f.oracle)),
    ).toEqual([])

    const journal = await readFile(join(dir, 'journal.ndjson'), 'utf8')
    expect(journal).toContain('"type":"act"')
    expect(JSON.parse(await readFile(join(dir, 'checkpoint.json'), 'utf8'))).toHaveProperty(
      'states',
    )
    expect(await readFile(join(dir, 'report.md'), 'utf8')).toContain('## 블랙박스 탐색 e2e')
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
