import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { LlmProvider, LlmRequest, ProcessRunner } from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { incidentTest } from '../src/commands/incident.ts'
import { run } from '../src/index.ts'

const incident = (id: string, status: string, components: string[] = []) =>
  [
    '---',
    `id: ${id}`,
    'title: Totals go negative',
    'severity: sev2',
    `status: ${status}`,
    'occurredAt: 2026-03-02',
    'requirements: [REQ-001]',
    `components: [${components.join(', ')}]`,
    '---',
    '',
    '## 증상',
    '',
    'Negative total.',
    '',
    '## 재현 절차',
    '',
    '1. add -1',
    '',
    '## 기대 동작',
    '',
    '- Negative numbers are rejected',
    '',
    '## 근본 원인',
    '',
    'No sign check.',
    '',
    '## 재발 방지',
    '',
    'Regression test.',
    '',
  ].join('\n')

const FILES: Record<string, string> = {
  'package.json': JSON.stringify({ workspaces: ['apps/*'] }),
  'apps/web/package.json': JSON.stringify({ name: 'web' }),
  'apps/web/src/math.ts': 'export const add = (a: number, b: number) => a + b\n',
  'apps/web/test/math.test.ts':
    "import { add } from '../src/math.ts'\nit('@INC-2026-001 rejects negatives', () => {})\n",
  'requirements/REQ-001.md':
    '---\nid: REQ-001\ntitle: Add\npriority: high\ncomponents:\n  - apps/web/src/math.ts\n---\n\n## 수용 기준\n\n- AC1: adds two numbers\n',
  'incidents/INC-2026-001.md': incident('INC-2026-001', 'resolved'),
}

let cwd: string
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-incident-'))
  for (const [path, content] of Object.entries(FILES)) {
    await mkdir(dirname(join(cwd, path)), { recursive: true })
    await writeFile(join(cwd, path), content)
  }
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(cwd, { recursive: true, force: true })
})

const write = async (path: string, content: string) => {
  await mkdir(dirname(join(cwd, path)), { recursive: true })
  await writeFile(join(cwd, path), content)
}

describe('qa incident lint', () => {
  it('passes when every resolved incident has a regression test', async () => {
    const result = await run(['incident', 'lint'], cwd)

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(
      'INC-2026-001 [resolved] Totals go negative — regression tests: apps/web/test/math.test.ts',
    )
    expect(result.stdout).toContain('1 incident(s), 0 error(s), 0 warning(s)')
  })

  it('fails when a resolved incident has no regression test', async () => {
    await write('incidents/INC-2026-002.md', incident('INC-2026-002', 'resolved'))
    const result = await run(['incident', 'lint'], cwd)

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('resolved incident INC-2026-002 has no regression test')
  })

  it('only warns for an open incident without a test yet', async () => {
    await write('incidents/INC-2026-002.md', incident('INC-2026-002', 'open'))
    const result = await run(['incident', 'lint'], cwd)

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('2 incident(s), 0 error(s), 1 warning(s)')
  })

  it('works in a project without a requirements folder', async () => {
    await rm(join(cwd, 'requirements'), { recursive: true })
    await write(
      'incidents/INC-2026-001.md',
      incident('INC-2026-001', 'resolved').replace('requirements: [REQ-001]', 'requirements: []'),
    )
    const result = await run(['incident', 'lint'], cwd)

    expect(result.stdout).toContain('1 incident(s), 0 error(s), 0 warning(s)')
    expect(result.exitCode).toBe(0)
  })

  it('still fails on other errors reading requirements', async () => {
    await rm(join(cwd, 'requirements'), { recursive: true })
    await write('requirements', 'not a folder')
    await expect(run(['incident', 'lint'], cwd)).rejects.toThrow(/ENOTDIR/)
  })

  it('ignores references outside the trace scope (framework packages use ids as data)', async () => {
    await write('qa.config.mjs', "export default { trace: { testFiles: ['apps/other/**'] } }\n")
    expect((await run(['incident', 'lint'], cwd)).exitCode).toBe(1)
  })
})

describe('qa incident new', () => {
  it('writes the next incident document from a GitHub issue', async () => {
    await write(
      'issue.json',
      JSON.stringify({
        number: 7,
        title: '[장애] 합계 오류',
        url: 'https://github.com/o/r/issues/7',
        body: '### 발생 시각\n\n2026-05-01\n\n### 증상\n\nx\n\n### 재현 절차\n\ny\n\n### 기대 동작\n\nz\n',
      }),
    )
    const idFile = join(cwd, 'tmp', 'id')
    await mkdir(dirname(idFile))
    const result = await run(['incident', 'new', '--issue', 'issue.json', '--id-file', idFile], cwd)

    expect(result).toEqual({ exitCode: 0, stdout: 'INC-2026-002 → incidents/INC-2026-002.md\n' })
    expect(await readFile(idFile, 'utf8')).toBe('INC-2026-002\n')
    const doc = await readFile(join(cwd, 'incidents/INC-2026-002.md'), 'utf8')
    expect(doc).toContain('status: open')
    expect(doc).toContain('issue: https://github.com/o/r/issues/7')
  })

  it('needs --issue', async () => {
    expect((await run(['incident', 'new'], cwd)).stdout).toContain(
      'incident new needs --issue <issue.json>',
    )
  })
})

describe('qa incident test', () => {
  const base = { dir: 'requirements', template: false, skipMutation: false, out: 'reports/testgen' }

  it('writes a regression skeleton tagged with the incident id in template mode', async () => {
    const result = await run(['incident', 'test', '--id', 'INC-2026-001', '--template'], cwd)

    expect(result).toEqual({
      exitCode: 0,
      stdout:
        'template written: test-design/INC-2026-001.md, apps/web/test/regression/INC-2026-001.test.ts (no model used)\n',
    })
    // No components on the incident → the components of REQ-001 are used.
    expect(
      await readFile(join(cwd, 'apps/web/test/regression/INC-2026-001.test.ts'), 'utf8'),
    ).toContain("it.todo('@INC-2026-001 Negative numbers are rejected')")
  })

  it('asks the model for a failing reproduction while the incident is open', async () => {
    await write(
      'incidents/INC-2026-002.md',
      incident('INC-2026-002', 'open', ['apps/web/src/math.ts']),
    )
    const prompts: LlmRequest[] = []
    const llm: LlmProvider = {
      name: 'fake:m',
      complete: async (request) => {
        prompts.push(request)
        return ''
      },
    }
    // Every command "passes": a passing test cannot reproduce an open incident.
    const runner: ProcessRunner = {
      run: async () => 0,
      capture: async () => ({ code: 0, output: '' }),
    }
    const result = await incidentTest({ ...base, cwd, id: 'INC-2026-002', llm, runner })

    expect(result.exitCode).toBe(1)
    expect(prompts[0]?.prompt).toContain('## Production incident INC-2026-002: Totals go negative')
    expect(prompts[0]?.prompt).toContain('apps/web/src/math.ts')
  })

  it('reports unknown incidents and missing arguments', async () => {
    expect((await run(['incident', 'test', '--id', 'INC-2026-404'], cwd)).stdout).toBe(
      'unknown incident INC-2026-404\n',
    )
    expect((await run(['incident', 'test'], cwd)).stdout).toContain(
      'incident test needs --id <INC-2026-001>',
    )
  })

  it('needs components on the incident or its requirements', async () => {
    await write(
      'incidents/INC-2026-003.md',
      incident('INC-2026-003', 'open').replace('requirements: [REQ-001]', 'requirements: []'),
    )
    expect((await run(['incident', 'test', '--id', 'INC-2026-003'], cwd)).stdout).toBe(
      'INC-2026-003 has no components (and no requirements with components)\n',
    )
  })
})
