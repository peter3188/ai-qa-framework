import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  impactReportSchema,
  type GitClient,
  type ImpactReport,
  type TestRunResult,
} from '@aqf/core'
import { computeImpact, createGitClient, renderImpactMarkdown, verifySelection } from '@aqf/impact'
import { lintRequirements, loadRequirementFiles } from '@aqf/requirements'
import { fromPlaywrightJson, fromVitestJson } from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import type { CommandResult } from './req-lint.ts'

export interface ImpactOptions {
  cwd: string
  dir: string
  base: string
  head: string
  out: string
  summary?: string
  git?: GitClient
  now?: Date
}

async function writeReport(cwd: string, out: string, name: string, json: unknown, md: string) {
  const dir = resolve(cwd, out)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${name}.json`), `${JSON.stringify(json, null, 2)}\n`)
  await writeFile(join(dir, `${name}.md`), md)
}

/** `qa impact` — which tests and E2E specs a change needs. */
export async function impact(options: ImpactOptions): Promise<CommandResult> {
  const { cwd } = options
  // Requirement lint errors are reported by `qa req lint`; impact only needs the components.
  const { requirements } = lintRequirements(await loadRequirementFiles(options.dir, cwd))
  const config = await loadQaConfig(cwd)
  const report = await computeImpact({
    repoRoot: cwd,
    base: options.base,
    head: options.head,
    git: options.git ?? createGitClient(cwd),
    config: config.impact,
    declaredDirs: config.projects.map((p) => p.dir),
    requirements,
    ...(options.now ? { now: options.now } : {}),
  })
  const markdown = renderImpactMarkdown(report)
  await writeReport(cwd, options.out, 'impact', report, markdown)
  if (options.summary) await appendFile(options.summary, markdown)
  return { exitCode: 0, stdout: markdown }
}

export async function readImpactReport(cwd: string, path: string): Promise<ImpactReport> {
  const text = await readFile(resolve(cwd, path), 'utf8').catch((cause: Error) => {
    throw new Error(`cannot read impact report ${path}: ${cause.message}`, { cause })
  })
  return impactReportSchema.parse(JSON.parse(text))
}

export interface VerifyOptions {
  cwd: string
  impact: string
  vitest: string[]
  playwright: string[]
  out: string
  summary?: string
  strict: boolean
}

/** `qa impact verify` — shadow-mode check of the selection against a full run. */
export async function impactVerify(options: VerifyOptions): Promise<CommandResult> {
  const { cwd } = options
  const report = await readImpactReport(cwd, options.impact)
  const runs: TestRunResult[] = []
  const read = async (path: string) => JSON.parse(await readFile(resolve(cwd, path), 'utf8'))
  for (const path of options.vitest) runs.push(fromVitestJson(await read(path), { cwd }))
  for (const path of options.playwright) runs.push(fromPlaywrightJson(await read(path), { cwd }))

  const result = verifySelection(report, runs)
  const markdown = renderImpactMarkdown(report, result)
  await writeReport(cwd, options.out, 'impact-verify', result, markdown)
  if (options.summary) await appendFile(options.summary, markdown)

  const failed = options.strict && result.misses.length > 0
  return {
    exitCode: failed ? 1 : 0,
    stdout: markdown + (failed ? `\n✖ ${result.misses.length} missed failing test(s)\n` : ''),
  }
}
