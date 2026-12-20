import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  CHECKS_FENCE,
  checksBlockOf,
  requirementChecksSchema,
  type BlackboxLlm,
  type CommandExec,
  type LlmProvider,
  type TestgenConfig,
} from '@aqf/core'
import { SECTIONS, parseIncident, section } from '@aqf/incidents'
import type { Criterion } from '@aqf/oracle'
import { parseCriteria } from '@aqf/requirements'
import { createCommandExec } from '@aqf/runner'
import {
  createClaudeCliProvider,
  createCodexCliProvider,
  createOllamaProvider,
  createOpenAICompatibleProvider,
} from '@aqf/testgen'
import { parse as parseYaml } from 'yaml'

/**
 * The local model of black-box exploration (track B4, docs/blackbox-qa.md §14.1): the runtime and
 * URL of `testgen` (one local server), the model and limits of `blackbox.llm`.
 */
export function explorationProvider(
  testgen: TestgenConfig,
  llm: BlackboxLlm,
  overrides: { model?: string; baseUrl?: string } = {},
  exec: CommandExec = createCommandExec(),
): LlmProvider {
  // `--model claude-cli[:model]` / `codex-cli[:model]` picks a personal-subscription CLI (§14.1).
  const cli = /^(claude-cli|codex-cli)(?::(.+))?$/.exec(overrides.model ?? '')
  const provider = cli?.[1] ?? llm.provider
  if (provider === 'claude-cli' || provider === 'codex-cli') {
    const model = cli ? cli[2] : llm.cliModel
    const cliOptions = { exec, timeoutMs: llm.timeoutMs, ...(model ? { model } : {}) }
    return provider === 'claude-cli'
      ? createClaudeCliProvider(cliOptions)
      : createCodexCliProvider(cliOptions)
  }
  const options = {
    baseUrl: overrides.baseUrl ?? testgen.baseUrl,
    model: overrides.model ?? llm.model,
    temperature: llm.temperature,
    timeoutMs: llm.timeoutMs,
    contextLength: llm.contextLength,
    think: llm.think,
    ...(process.env[testgen.apiKeyEnv] ? { apiKey: process.env[testgen.apiKeyEnv] as string } : {}),
  }
  return testgen.provider === 'openai-compatible'
    ? createOpenAICompatibleProvider(options)
    : createOllamaProvider(options)
}

/** Error-guessing heuristics of §4.3 that apply to any web application. */
export const ERROR_GUESSING: readonly string[] = [
  'submit a form twice quickly (double submit); press back or reload right after submitting',
  'boundary and odd values: 0, negative, very large, decimals, empty, spaces, very long text',
  'open every detail page and footer/help link: broken links and pages that crash',
  'put items of every category in the cart, then look at the cart and the totals',
  'go through multi-step flows to the end, then use back and reload on each step',
]

/**
 * The error-guessing list plus the root causes of past incidents (§4.3: incidents feed the
 * heuristics). Unreadable incident files are skipped — `incident lint` reports them.
 */
export async function errorGuessingHints(cwd: string, dir = 'incidents'): Promise<string[]> {
  const hints = [...ERROR_GUESSING]
  let files: string[] = []
  try {
    files = (await readdir(resolve(cwd, dir))).filter((f) => /^INC-\d{4}-\d+\.md$/.test(f))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  for (const file of files.sort()) {
    const path = join(dir, file)
    const { incident } = parseIncident(await readFile(resolve(cwd, path), 'utf8'), path)
    const cause = incident && section(incident.sections, SECTIONS.cause)?.split('\n')[0]?.trim()
    if (incident && cause) hints.push(`past incident ${incident.id}: ${cause.slice(0, 200)}`)
  }
  return hints
}

/**
 * Acceptance criteria for the judgment oracle (§5.2). `unchecked`: only criteria without a
 * ```qa-checks row (what nothing else verifies). `all`: every criterion of the requirements.
 */
export async function judgmentCriteria(
  cwd: string,
  ids: readonly string[],
  mode: 'unchecked' | 'all',
  dir = 'requirements',
): Promise<Criterion[]> {
  const out: Criterion[] = []
  for (const id of ids) {
    if (!/^REQ-\d{3,}$/.test(id)) throw new Error(`not a requirement id: ${id}`)
    const markdown = await readFile(resolve(cwd, dir, `${id}.md`), 'utf8')
    const checked = new Set<string>()
    const block = checksBlockOf(markdown)
    if (mode === 'unchecked' && block !== undefined) {
      const parsed = requirementChecksSchema.safeParse(parseYaml(block))
      if (!parsed.success) throw new Error(`${id}: invalid ${CHECKS_FENCE}`)
      for (const check of parsed.data.checks) checked.add(check.ac)
    }
    for (const c of parseCriteria(markdown).criteria) {
      if (!checked.has(c.id)) out.push({ id: `${id}:${c.id}`, text: c.text })
    }
  }
  return out
}
