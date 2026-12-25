import { parseArgs } from 'node:util'
import { platformSchema } from '@aqf/core'
import { dashboardCollect, dashboardPublish, dashboardPublishEval } from './commands/dashboard.ts'
import {
  exploreResume,
  exploreRun,
  exploreStop,
  type ExplorePolicy,
  type JudgeMode,
} from './commands/explore.ts'
import { exploreEval, exploreEvalMerge } from './commands/explore-eval.ts'
import { explorePromote } from './commands/explore-promote.ts'
import { flaky } from './commands/flaky.ts'
import { gate } from './commands/gate.ts'
import { risk } from './commands/risk.ts'
import { impact, impactVerify } from './commands/impact.ts'
import { incidentLint, incidentNew, incidentTest } from './commands/incident.ts'
import { testgen } from './commands/testgen.ts'
import { reqLint, type CommandResult } from './commands/req-lint.ts'
import { runTests } from './commands/run.ts'
import { trace } from './commands/trace.ts'

export const HELP = `qa — AI-QA Framework CLI

Usage:
  qa req lint [--dir requirements]
  qa trace --vitest <report.json>... --playwright <report.json>... [--results <results.json>...]
           [--dir requirements] [--out reports/trace] [--summary <file>] [--strict]
  qa impact [--base origin/main] [--head HEAD] [--out reports/impact] [--summary <file>]
  qa impact verify --impact <impact.json> --vitest <report.json>... --playwright <report.json>...
           [--out reports/impact] [--summary <file>] [--strict]
  qa run unit|e2e --impact <impact.json> [--mode shadow|enforce] [--platform npm,android,…] [--workspace <dir,…>] [--list-workspaces] [--dry-run]
  qa run mutation --impact <impact.json> [--scope changed|all] [--platform npm,android,…] [--workspace <dir,…>] [--list-workspaces] [--dry-run]
  qa gate --vitest <report.json>... --playwright <report.json>... --lcov <lcov.info>...
          [--trace <trace.json>] [--impact <impact.json>] [--jobs <json>] [--base <sha>]
          [--mutation <mutation.json>...] [--out reports/gate] [--summary <file>] [--run-url <url>]
          [--baseline <qa-data index.json>] [--explore <findings.json>...]   (G11·G12, track B6)
  qa risk --base <sha> --head <sha> [--title <pr title>] [--labels a,b] [--out reports/risk]
  qa flaky --vitest <report.json>... --playwright <report.json>... [--junit [label=]<report.xml>...]
          [--nunit [label=]<report.xml>...] [--declared <run-dir>...] [--out reports/flaky]
          [--summary <file>] [--run-url <url>] [--fail-on-flaky]
  qa testgen --req <REQ-001> [--model <name>] [--base-url <url>] [--provider ollama|openai-compatible]
          [--template] [--skip-mutation] [--out reports/testgen] [--summary <file>]
  qa incident new --issue <issue.json> [--id-file <file>]
  qa incident lint [--dir requirements]
  qa incident test --id <INC-2026-001> [same options as testgen]
  qa dashboard collect --gate <gate.json> [--vitest ...] [--playwright ...] [--mutation ...]
          [--trace <trace.json>] [--impact <impact.json>] [--run-id <id>] [--run-url <url>]
          [--sha <sha>] [--ref <branch>] [--event <name>] [--pr <n>] [--out reports/dashboard]
  qa dashboard publish --snapshot <snapshot.json> --data <qa-data dir> [--keep 200]
  qa dashboard publish --eval <eval.json> --data <qa-data dir> --run-id <id> --sha <sha> --ref <branch>
          [--run-url <https url>] [--keep 200]   (black-box evaluation history, kept per policy)
          [--run-id/--run-url/--sha/--ref/--event/--pr: trusted values that override the snapshot]
  qa explore run --env <name> [--req REQ-008,REQ-009] [--max-steps <n>|0] [--run-id <id>] [--out .qa/explore] [--summary <file>]
          [--policy deterministic|llm] [--charter charters/x.md] [--judge off|unchecked|all] [--model <ollama model>]
  qa explore stop <run-id>     qa explore resume <run-id>
  qa explore eval --faults <faults.yaml> [--repeat 3] [--only F01,F02] [--no-control] [--shard 1/4] [--policy …] [--charter …] [--model …]
          [--max-steps <n>] [--labels-file <labels.yaml>] [--out reports/explore-eval] [--summary <file>]
  qa explore eval merge <eval.json>... --faults <faults.yaml> [--out reports/explore-eval] [--summary <file>]
  qa explore promote --finding <F-run-n> [--run-id <run-id>] [--issue <issue.md>] [--out <dir>]
  qa explore promote --question <F-run-n> [--run-id <run-id>] [--out <dir>]

Commands:
  req lint       Validate requirement files (frontmatter, acceptance criteria, ids)
  trace          Map test results to requirements and write trace.json / trace.md
  impact         Select the unit tests and E2E specs a change needs (git diff + dependency graph)
  impact verify  Compare a full test run with the selection (misses must stay at 0)
  run            Run tests from an impact report. shadow = everything, enforce = selection only
  gate           Evaluate the Quality Gate (docs/qa-strategy.md §5.1); exit 1 when it fails
  risk           Pull request risk for auto-merge: low (merge after CI) or high (a person decides)
  flaky          Compare repeated runs (nightly) and list flaky tests; quarantine via qa.config
  testgen        Generate tests for a requirement with a local model (design → code → verify)
  incident new   Draft incidents/INC-YYYY-NNN.md from a GitHub issue (gh issue view --json)
  incident lint  Validate incidents; resolved incidents must keep a regression test
  incident test  Generate a regression test (open: must fail now, resolved: must pass)
  dashboard      collect: CI reports → snapshot.json; publish: add it to the qa-data history
  explore run    Black-box exploration of a declared test environment (docs/blackbox-qa.md)
  explore stop|resume  Stop a running exploration at its next step / continue it from its checkpoint
  explore eval   Detection rate, false positives and cost against a fault-injected target (§10)
  explore promote  Confirmed finding → incident draft + Playwright regression test (or Issue body) (§8)
`

const usage = (message: string): CommandResult => ({ exitCode: 1, stdout: `${message}\n\n${HELP}` })

/** Parses argv and runs a command. */
export async function run(argv: readonly string[], cwd: string): Promise<CommandResult> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      dir: { type: 'string', default: 'requirements' },
      vitest: { type: 'string', multiple: true, default: [] },
      playwright: { type: 'string', multiple: true, default: [] },
      junit: { type: 'string', multiple: true, default: [] },
      nunit: { type: 'string', multiple: true, default: [] },
      declared: { type: 'string', multiple: true, default: [] },
      results: { type: 'string', multiple: true, default: [] },
      out: { type: 'string' },
      summary: { type: 'string' },
      strict: { type: 'boolean', default: false },
      base: { type: 'string', default: 'origin/main' },
      head: { type: 'string', default: 'HEAD' },
      impact: { type: 'string' },
      lcov: { type: 'string', multiple: true, default: [] },
      trace: { type: 'string' },
      jobs: { type: 'string' },
      'run-url': { type: 'string' },
      mutation: { type: 'string', multiple: true, default: [] },
      explore: { type: 'string', multiple: true, default: [] },
      scope: { type: 'string', default: 'changed' },
      req: { type: 'string' },
      id: { type: 'string' },
      issue: { type: 'string' },
      'id-file': { type: 'string' },
      gate: { type: 'string' },
      baseline: { type: 'string' },
      'fail-on-flaky': { type: 'boolean', default: false },
      title: { type: 'string' },
      labels: { type: 'string' },
      snapshot: { type: 'string' },
      eval: { type: 'string' },
      data: { type: 'string' },
      keep: { type: 'string', default: '200' },
      'run-id': { type: 'string' },
      sha: { type: 'string' },
      ref: { type: 'string' },
      event: { type: 'string' },
      pr: { type: 'string' },
      model: { type: 'string' },
      'base-url': { type: 'string' },
      provider: { type: 'string' },
      template: { type: 'boolean', default: false },
      'skip-mutation': { type: 'boolean', default: false },
      mode: { type: 'string', default: 'shadow' },
      platform: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      workspace: { type: 'string' },
      'list-workspaces': { type: 'boolean', default: false },
      env: { type: 'string' },
      'max-steps': { type: 'string' },
      policy: { type: 'string' },
      charter: { type: 'string' },
      judge: { type: 'string' },
      faults: { type: 'string' },
      repeat: { type: 'string', default: '3' },
      only: { type: 'string' },
      'no-control': { type: 'boolean', default: false },
      shard: { type: 'string' },
      'labels-file': { type: 'string' },
      finding: { type: 'string' },
      question: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })

  const [command, sub] = positionals
  if (values.help || !command) return { exitCode: values.help ? 0 : 1, stdout: HELP }
  const summary = values.summary ? { summary: values.summary } : {}

  if (command === 'req' && sub === 'lint') return reqLint({ cwd, dir: values.dir })

  if (command === 'trace') {
    if (
      values.vitest.length === 0 &&
      values.playwright.length === 0 &&
      values.results.length === 0
    ) {
      return usage('trace needs at least one --vitest, --playwright or --results report')
    }
    return trace({
      cwd,
      dir: values.dir,
      vitest: values.vitest,
      playwright: values.playwright,
      results: values.results,
      out: values.out ?? 'reports/trace',
      strict: values.strict,
      ...summary,
    })
  }

  if (command === 'impact' && sub === 'verify') {
    return impactVerify({
      cwd,
      impact: values.impact ?? 'reports/impact/impact.json',
      vitest: values.vitest,
      playwright: values.playwright,
      out: values.out ?? 'reports/impact',
      strict: values.strict,
      ...summary,
    })
  }

  if (command === 'impact' && sub === undefined) {
    return impact({
      cwd,
      dir: values.dir,
      base: values.base,
      head: values.head,
      out: values.out ?? 'reports/impact',
      ...summary,
    })
  }

  const platforms = values.platform?.split(',').map((p) => p.trim())
  const badPlatform = platforms?.find((p) => p !== 'npm' && !platformSchema.safeParse(p).success)
  const workspaces = values.workspace
    ?.split(',')
    .map((w) => w.trim().replace(/\/+$/, ''))
    .filter((w) => w !== '')
  const runSelection = {
    ...(platforms ? { platforms } : {}),
    ...(workspaces ? { workspaces } : {}),
    listWorkspaces: values['list-workspaces'],
    dryRun: values['dry-run'],
  }

  if (command === 'run' && badPlatform !== undefined) {
    return usage(
      `--platform must list npm or ${platformSchema.options.join(', ')} (got ${badPlatform})`,
    )
  }

  if (command === 'run' && sub === 'mutation') {
    if (values.scope !== 'changed' && values.scope !== 'all') {
      return usage(`--scope must be changed or all (got ${values.scope})`)
    }
    return runTests({
      cwd,
      kind: 'mutation',
      impact: values.impact ?? 'reports/impact/impact.json',
      mode: 'enforce',
      scope: values.scope,
      ...runSelection,
    })
  }

  if (command === 'run' && (sub === 'unit' || sub === 'e2e')) {
    if (values.mode !== 'shadow' && values.mode !== 'enforce') {
      return usage(`--mode must be shadow or enforce (got ${values.mode})`)
    }
    return runTests({
      cwd,
      kind: sub,
      impact: values.impact ?? 'reports/impact/impact.json',
      mode: values.mode,
      ...runSelection,
    })
  }

  if (command === 'dashboard' && sub === 'collect') {
    // GitHub sets unused variables to '' (GITHUB_HEAD_REF on push), so `||`, not `??`.
    const env = process.env
    const id =
      values['run-id'] ||
      (env.GITHUB_RUN_ID ? `${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT || '1'}` : 'local')
    const pr = values.pr ? Number(values.pr) : undefined
    if (pr !== undefined && !(Number.isInteger(pr) && pr > 0)) {
      return usage(`--pr must be a positive number (got ${values.pr})`)
    }
    return dashboardCollect({
      cwd,
      vitest: values.vitest,
      playwright: values.playwright,
      mutation: values.mutation,
      run: {
        id,
        sha: values.sha || env.GITHUB_SHA || '0000000',
        ref: values.ref || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || 'local',
        event: values.event || env.GITHUB_EVENT_NAME || 'local',
        createdAt: new Date().toISOString(),
        ...(values['run-url'] ? { url: values['run-url'] } : {}),
        ...(pr !== undefined ? { pr } : {}),
      },
      out: values.out ?? 'reports/dashboard',
      ...(values.gate ? { gate: values.gate } : {}),
      ...(values.trace ? { trace: values.trace } : {}),
      ...(values.impact ? { impact: values.impact } : {}),
    })
  }

  if (command === 'dashboard' && sub === 'publish' && values.eval) {
    if (!values.data || !values['run-id'] || !values.sha || !values.ref) {
      return usage('dashboard publish --eval needs --data, --run-id, --sha and --ref')
    }
    const keep = Number(values.keep)
    if (!Number.isInteger(keep) || keep < 1) return usage(`--keep must be ≥ 1 (got ${values.keep})`)
    return dashboardPublishEval({
      cwd,
      eval: values.eval,
      data: values.data,
      keep,
      run: {
        id: values['run-id'],
        sha: values.sha,
        ref: values.ref,
        ...(values['run-url'] ? { url: values['run-url'] } : {}),
      },
    })
  }

  if (command === 'dashboard' && sub === 'publish') {
    if (!values.snapshot || !values.data) {
      return usage('dashboard publish needs --snapshot <snapshot.json> and --data <dir>')
    }
    const keep = Number(values.keep)
    if (!Number.isInteger(keep) || keep < 1) return usage(`--keep must be ≥ 1 (got ${values.keep})`)
    const pr = values.pr ? Number(values.pr) : undefined
    const trusted = {
      ...(values['run-id'] ? { id: values['run-id'] } : {}),
      ...(values['run-url'] ? { url: values['run-url'] } : {}),
      ...(values.sha ? { sha: values.sha } : {}),
      ...(values.ref ? { ref: values.ref } : {}),
      ...(values.event ? { event: values.event } : {}),
      ...(pr !== undefined && Number.isInteger(pr) && pr > 0 ? { pr } : {}),
    }
    return dashboardPublish({
      cwd,
      snapshot: values.snapshot,
      data: values.data,
      keep,
      ...(Object.keys(trusted).length > 0 ? { run: trusted } : {}),
    })
  }

  if (command === 'incident' && sub === 'lint') return incidentLint({ cwd, dir: values.dir })

  if (command === 'incident' && sub === 'new') {
    if (!values.issue) return usage('incident new needs --issue <issue.json>')
    return incidentNew({
      cwd,
      issue: values.issue,
      ...(values['id-file'] ? { idFile: values['id-file'] } : {}),
    })
  }

  if (command === 'testgen' || (command === 'incident' && sub === 'test')) {
    const incident = command === 'incident'
    if (incident && !values.id) return usage('incident test needs --id <INC-2026-001>')
    if (!incident && !values.req) return usage('testgen needs --req <REQ-001>')
    if (
      values.provider &&
      values.provider !== 'ollama' &&
      values.provider !== 'openai-compatible'
    ) {
      return usage(`--provider must be ollama or openai-compatible (got ${values.provider})`)
    }
    const common = {
      cwd,
      dir: values.dir,
      template: values.template,
      skipMutation: values['skip-mutation'],
      out: values.out ?? 'reports/testgen',
      ...(values.model ? { model: values.model } : {}),
      ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}),
      ...(values.provider ? { provider: values.provider } : {}),
      ...summary,
    }
    return incident
      ? incidentTest({ ...common, id: values.id ?? '' })
      : testgen({ ...common, requirement: values.req ?? '' })
  }

  if (command === 'risk') {
    if (!argv.includes('--base')) return usage('risk needs --base <sha> (and --head <sha>)')
    return risk({
      cwd,
      base: values.base,
      head: values.head,
      out: values.out ?? 'reports/risk',
      ...(values.title !== undefined ? { title: values.title } : {}),
      ...(values.labels
        ? {
            labels: values.labels
              .split(',')
              .map((l) => l.trim())
              .filter(Boolean),
          }
        : {}),
      ...summary,
    })
  }

  if (command === 'flaky') {
    return flaky({
      cwd,
      vitest: values.vitest,
      playwright: values.playwright,
      junit: values.junit,
      nunit: values.nunit,
      declared: values.declared,
      out: values.out ?? 'reports/flaky',
      failOnFlaky: values['fail-on-flaky'],
      ...(values['run-url'] ? { runUrl: values['run-url'] } : {}),
      ...summary,
    })
  }

  const maxSteps = values['max-steps'] === undefined ? undefined : Number(values['max-steps'])
  if (
    command === 'explore' &&
    maxSteps !== undefined &&
    !(Number.isInteger(maxSteps) && maxSteps >= 0)
  ) {
    return usage(`--max-steps must be 0 or a positive integer (got ${values['max-steps']})`)
  }
  const steps = maxSteps !== undefined ? { maxSteps } : {}
  if (command === 'explore' && values.policy && !['deterministic', 'llm'].includes(values.policy)) {
    return usage(`--policy must be deterministic or llm (got ${values.policy})`)
  }
  if (
    command === 'explore' &&
    values.judge &&
    !['off', 'unchecked', 'all'].includes(values.judge)
  ) {
    return usage(`--judge must be off, unchecked or all (got ${values.judge})`)
  }
  const llmChoices = {
    ...(values.policy ? { policy: values.policy as ExplorePolicy } : {}),
    ...(values.charter ? { charter: values.charter } : {}),
    ...(values.judge ? { judge: values.judge as JudgeMode } : {}),
    ...(values.model ? { model: values.model } : {}),
  }

  if (command === 'explore' && (sub === 'resume' || sub === 'stop')) {
    const runId = positionals[2]
    if (!runId) return usage(`explore ${sub} needs a run id (folder name under .qa/explore)`)
    const control = { cwd, runId, ...(values.out ? { out: values.out } : {}) }
    return sub === 'stop' ? exploreStop(control) : exploreResume(control)
  }

  if (command === 'explore' && sub === 'run') {
    if (!values.env)
      return usage('explore run needs --env <name> (qa.config blackbox.environments)')
    return exploreRun({
      cwd,
      env: values.env,
      ...steps,
      ...(values.req
        ? { requirements: values.req.split(',').map((id) => id.trim().toUpperCase()) }
        : {}),
      ...(values['run-id'] ? { runId: values['run-id'] } : {}),
      ...(values.out ? { out: values.out } : {}),
      ...llmChoices,
      ...summary,
    })
  }

  if (command === 'explore' && sub === 'promote') {
    const finding = values.question ?? values.finding
    if (!finding) return usage('explore promote needs --finding <F-run-n> or --question <F-run-n>')
    if (values.question && values.finding)
      return usage('explore promote takes --finding or --question, not both')
    return explorePromote({
      cwd,
      finding,
      mode: values.question ? 'question' : values.issue ? 'issue' : 'regression',
      ...(values['run-id'] ? { run: values['run-id'] } : {}),
      ...(values.issue ? { issueFile: values.issue } : {}),
      ...(values.out ? { out: values.out } : {}),
    })
  }

  if (command === 'explore' && sub === 'eval') {
    if (!values.faults) return usage('explore eval needs --faults <faults.yaml>')
    const out = values.out ? { out: values.out } : {}
    if (positionals[2] === 'merge') {
      return exploreEvalMerge({
        cwd,
        faults: values.faults,
        inputs: positionals.slice(3),
        ...out,
        ...summary,
      })
    }
    const repeat = Number(values.repeat)
    if (!(Number.isInteger(repeat) && repeat > 0)) {
      return usage(`--repeat must be a positive integer (got ${values.repeat})`)
    }
    return exploreEval({
      cwd,
      faults: values.faults,
      repeat,
      ...steps,
      ...(values.only ? { only: values.only.split(',').map((id) => id.trim().toUpperCase()) } : {}),
      ...(values['no-control'] ? { control: false } : {}),
      ...(values.shard ? { shard: values.shard } : {}),
      ...(values['labels-file'] ? { labels: values['labels-file'] } : {}),
      ...llmChoices,
      ...out,
      ...summary,
    })
  }

  if (command === 'gate') {
    return gate({
      cwd,
      vitest: values.vitest,
      playwright: values.playwright,
      lcov: values.lcov,
      mutation: values.mutation,
      explore: values.explore,
      head: values.head,
      out: values.out ?? 'reports/gate',
      ...(values.trace ? { trace: values.trace } : {}),
      ...(values.impact ? { impact: values.impact } : {}),
      ...(values.baseline ? { baseline: values.baseline } : {}),
      ...(values.jobs ? { jobs: values.jobs } : {}),
      // Only diff when a base was given explicitly (the default is for `qa impact`).
      ...(argv.includes('--base') ? { base: values.base } : {}),
      ...(values['run-url'] ? { runUrl: values['run-url'] } : {}),
      ...summary,
    })
  }

  return usage(`unknown command: ${positionals.join(' ')}`)
}
