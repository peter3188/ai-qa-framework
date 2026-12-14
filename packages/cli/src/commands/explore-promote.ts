import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import {
  checkEnvironment,
  explorationRunSchema,
  type BrowserDriver,
  type ExplorationRun,
  type Finding,
  type ProcessRunner,
  type ResolvedEnvironment,
} from '@aqf/core'
import { regressionSpecFile, renderRegressionSpec, replayFinding, runDesign } from '@aqf/explore'
import { incidentFromFinding, issueBodyFromFinding, specQuestionBody } from '@aqf/incidents'
import { createProcessRunner } from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import { designJudge, genericJudge, playwrightDriver } from './explore.ts'
import type { CommandResult } from './req-lint.ts'

/*
 * `qa explore promote` (docs/blackbox-qa.md §8, track B5): a black-box finding joins the existing
 * incident flow. A confirmed finding is replayed again without an LLM first — if it no longer
 * reproduces it is not promoted (ADR-025, ADR-017: an open incident adopts only a test that fails
 * now). Wiring only: explore (replay, spec template), incidents (documents) and the driver meet here.
 */

export type PromoteMode = 'regression' | 'issue' | 'question'

export interface ExplorePromoteOptions {
  cwd: string
  /** `F-<run-id>-<n>`. */
  finding: string
  /** Run id; default: taken from the finding id. */
  run?: string
  mode: PromoteMode
  /**
   * One folder for everything written (incident, spec, issue body), e.g. a scratch folder in CI.
   * Default: `incidents/`, the environment's regression folder, `reports/explore-promote/`.
   */
  out?: string
  /** Issue mode: where the Issue Form body is written. */
  issueFile?: string
  /** For tests. */
  driver?: BrowserDriver
  runner?: ProcessRunner
  expectTimeoutMs?: number
}

const fail = (lines: string[]): CommandResult => ({
  exitCode: 1,
  stdout: `${lines.join('\n')}\n승격하지 않았습니다.\n`,
})

/** `F-eval-f08-r1-3` → `eval-f08-r1`. */
export function runIdOf(findingId: string): string | undefined {
  return /^F-([\w-]+)-\d+$/.exec(findingId)?.[1]
}

async function readRun(dir: string): Promise<ExplorationRun> {
  return explorationRunSchema.parse(JSON.parse(await readFile(join(dir, 'run.json'), 'utf8')))
}

async function incidentIds(dirs: readonly string[]): Promise<string[]> {
  const ids: string[] = []
  for (const dir of dirs) {
    try {
      for (const name of await readdir(dir)) {
        const id = /^(INC-\d{4}-\d{3})\.md$/.exec(name)?.[1]
        if (id) ids.push(id)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return ids
}

async function write(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
}

export async function explorePromote(options: ExplorePromoteOptions): Promise<CommandResult> {
  const qa = await loadQaConfig(options.cwd)
  const config = qa.blackbox
  const runId = options.run ?? runIdOf(options.finding)
  if (!runId) return fail([`결함 id 형식이 아닙니다: ${options.finding} (F-<run-id>-<n>)`])
  const runDir = resolve(options.cwd, config.runsDir, runId)
  let run: ExplorationRun
  try {
    run = await readRun(runDir)
  } catch (error) {
    return fail([`실행 기록을 읽지 못했습니다: ${runDir}/run.json (${(error as Error).message})`])
  }
  const finding = run.findings.find((f) => f.id === options.finding)
  if (!finding) {
    const ids = run.findings.map((f) => f.id).join(', ') || '(없음)'
    return fail([`${options.finding} 이(가) 실행 ${runId}에 없습니다. 결함: ${ids}`])
  }
  const source = { runId, observedOn: run.startedAt.slice(0, 10) }
  const out = (fallback: string) => resolve(options.cwd, options.out ?? fallback)
  const shown = (path: string) => relative(options.cwd, path)

  // ---- Spec questions: an issue body for the planner, nothing to replay.
  if (options.mode === 'question') {
    if (finding.verdict !== 'spec-question') {
      return fail([
        `${finding.id}는 ${finding.verdict}입니다. --question 은 spec-question 결함만 받습니다.`,
      ])
    }
    const path = join(out('reports/explore-promote'), `${finding.id}-question.md`)
    await write(path, specQuestionBody(finding, source))
    return {
      exitCode: 0,
      stdout: `기획 확인 Issue 본문: ${shown(path)}\n라벨 \`spec-question\` 으로 등록하세요 (gh issue create --label spec-question --body-file ${shown(path)}).\n`,
    }
  }

  if (finding.verdict !== 'confirmed') {
    return fail([
      `${finding.id}는 ${finding.verdict}입니다. 확정 결함만 장애로 승격합니다 (ADR-025).`,
      ...(finding.verdict === 'spec-question' ? ['기획 확인은 --question 을 쓰세요.'] : []),
    ])
  }
  if (options.mode === 'regression' && !finding.row) {
    return fail([
      `${finding.id}는 탐색(explore) 결함이라 회귀 스펙 템플릿이 없습니다 (design 모드 결함만 지원).`,
      '`--issue` 로 장애 Issue를 등록하면 incident 워크플로가 재현 테스트를 만듭니다.',
    ])
  }

  // ---- Re-confirm without an LLM (the page may have changed since the run).
  const declared = config.environments.find((e) => e.name === run.environment)
  if (!declared) return fail([`환경 "${run.environment}" 이(가) qa.config 에 없습니다.`])
  const check = checkEnvironment(declared, config)
  if (!check.ok) return fail(check.reasons)
  const environment: ResolvedEnvironment = check.environment
  const runner = options.runner ?? createProcessRunner()
  const reset = async () => {
    if (!environment.resetCommand) return true
    return (await runner.run('sh', ['-c', environment.resetCommand], { cwd: options.cwd })) === 0
  }
  const driver = options.driver ?? (await playwrightDriver())
  const attempts = config.budgets.maxReplayAttempts
  let reproduced: number
  if (finding.row) {
    const design = await runDesign({
      environment,
      driver,
      judge: designJudge,
      specs: [],
      rows: [finding.row],
      reset,
      replayAttempts: attempts,
      maxMinimizeTries: 0,
      runId: `promote-${runId}`,
      ...(options.expectTimeoutMs !== undefined
        ? { expectTimeoutMs: options.expectTimeoutMs }
        : {}),
    })
    reproduced = design.rows[0]?.status === 'confirmed' ? attempts : 0
  } else {
    reproduced = (
      await replayFinding(finding, { environment, driver, judge: genericJudge, reset, attempts })
    ).reproduced
  }
  await reset()
  if (reproduced < attempts) {
    return fail([
      `${finding.id}가 다시 재현되지 않습니다 (LLM 없는 재실행 ${reproduced}/${attempts}).`,
      '이미 고쳐졌거나 간헐 결함입니다. 열린 장애는 지금 실패하는 테스트만 채택합니다 (ADR-017).',
    ])
  }
  const confirmed: Finding = { ...finding, reproduction: { attempts, reproduced } }

  if (options.mode === 'issue') {
    const path = options.issueFile
      ? resolve(options.cwd, options.issueFile)
      : join(out('reports/explore-promote'), `${finding.id}-issue.md`)
    await write(path, issueBodyFromFinding(confirmed, source))
    return {
      exitCode: 0,
      stdout: [
        `재확인: ${reproduced}/${attempts}회 재현`,
        `장애 Issue 본문: ${shown(path)}`,
        `등록: gh issue create --label incident --title ${JSON.stringify(`[장애] ${finding.title.slice(0, 80)}`)} --body-file ${shown(path)}`,
        '',
      ].join('\n'),
    }
  }

  // ---- Incident draft + regression spec.
  const row = finding.row
  if (!row) return fail(['design 행이 없습니다.']) // narrowed above; keeps the types honest
  const incidentsDir = out(qa.incidentsDir)
  const existing = await incidentIds([resolve(options.cwd, qa.incidentsDir), incidentsDir])
  const incident = incidentFromFinding(confirmed, source, { existingIds: existing })
  const incidentPath = join(incidentsDir, `${incident.id}.md`)
  const specPath = join(
    out(environment.regressionDir ?? config.regressionDir),
    regressionSpecFile(incident.id),
  )
  await write(incidentPath, incident.markdown)
  await write(
    specPath,
    renderRegressionSpec(row, { incidentId: incident.id, findingId: finding.id, runId }),
  )
  return {
    exitCode: 0,
    stdout: [
      `재확인: ${reproduced}/${attempts}회 재현`,
      `장애 초안: ${shown(incidentPath)} (status: open)`,
      `회귀 스펙: ${shown(specPath)} (@${incident.id}, @${row.requirement}:${row.ac})`,
      '열린 장애의 회귀 스펙은 지금 실패해야 합니다. 대상에서 실행해 확인한 뒤 PR로 올리세요 (사람 리뷰).',
      '',
    ].join('\n'),
  }
}
