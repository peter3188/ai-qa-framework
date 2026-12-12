import type { LlmProvider, LlmRequest, ProcessRunner } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { fixImports, generateTests, parseCodeAnswer, type GenerateInput } from '../src/index.ts'

const REQ = {
  id: 'REQ-001',
  title: '수량 검증',
  criteria: [
    { id: 'AC1', text: '1~99 허용' },
    { id: 'AC2', text: '0 거부' },
  ],
  text: '---\nid: REQ-001\n---\n## 수용 기준\n- AC1: 1~99 허용\n- AC2: 0 거부\n',
}

const DESIGN = JSON.stringify({
  cases: [
    {
      criterion: 'AC1',
      technique: 'boundary-value',
      description: 'accepts 1',
      input: '1',
      expected: 'ok',
    },
    {
      criterion: 'AC2',
      technique: 'boundary-value',
      description: 'rejects 0',
      input: '0',
      expected: 'below-min',
    },
  ],
})

const GOOD = `import { expect, it } from 'vitest'
import { validateQuantity } from '../../app/utils/cart'
it('[REQ-001:AC1] accepts 1', () => expect(validateQuantity(1).ok).toBe(true))
it('[REQ-001:AC2] rejects 0', () => expect(validateQuantity(0).ok).toBe(false))`

const code = (text: string, suspectedBug = '') =>
  `Here is the file:\n\n\`\`\`ts\n${text}\n\`\`\`\n${suspectedBug ? `SUSPECTED_BUG: ${suspectedBug}\n` : ''}`

/** Provider answering from a queue and recording prompts. */
function provider(answers: string[]) {
  const prompts: LlmRequest[] = []
  const llm: LlmProvider = {
    name: 'fake:model',
    complete: async (request) => {
      prompts.push(request)
      const next = answers.shift()
      if (next === undefined) throw new Error('no more answers')
      return next
    },
  }
  return { llm, prompts }
}

const strykerReport = (statuses: string[]) =>
  JSON.stringify({
    files: { 'app/utils/cart.ts': { mutants: statuses.map((status) => ({ status })) } },
  })

/** Runner whose results are scripted per command; Stryker writes its report into `files`. */
function runner(
  files: Map<string, string>,
  script: {
    typecheck?: number[]
    test?: number[]
    kills?: string[][]
    /** Vitest JSON results per run: titles that passed / failed. */
    outcomes?: { passed: string[]; failed: string[]; message?: string }[]
  } = {},
) {
  const calls: string[] = []
  const take = (list: number[] | undefined) => list?.shift() ?? 0
  const fake: ProcessRunner = {
    run: async () => 0,
    capture: async (command, args) => {
      calls.push(`${command} ${args.join(' ')}`)
      if (args.includes('typecheck')) {
        const code = take(script.typecheck)
        return { code, output: code ? 'error TS2307: Cannot find module' : '' }
      }
      if (args[0] === 'vitest') {
        const outcome = script.outcomes?.shift()
        if (outcome) {
          const assertionResults = [
            ...outcome.passed.map((title) => ({ title, status: 'passed' })),
            ...outcome.failed.map((title) => ({
              title,
              status: 'failed',
              failureMessages: [
                `${outcome.message ?? `AssertionError: ${title} failed`}\n    at x`,
              ],
            })),
          ]
          files.set(
            'apps/web/reports/testgen/vitest.json',
            JSON.stringify({ testResults: [{ assertionResults }] }),
          )
        }
        const code = take(script.test)
        return { code, output: code ? 'AssertionError: expected 1 to be 2' : 'ok' }
      }
      files.set(
        'apps/web/reports/testgen/mutation.json',
        strykerReport(script.kills?.shift() ?? ['Killed', 'Survived']),
      )
      return { code: 0, output: 'stryker done' }
    },
  }
  return { fake, calls }
}

function setup(
  answers: string[],
  script?: Parameters<typeof runner>[1],
  extra: Partial<GenerateInput> = {},
) {
  const files = new Map<string, string>([
    ['apps/web/stryker.config.json', '{"mutate":["app/**/*.ts"],"concurrency":2}'],
  ])
  const writes: string[] = []
  const { llm, prompts } = provider(answers)
  const { fake, calls } = runner(files, script)
  const input: GenerateInput = {
    requirement: REQ,
    sources: [
      { path: 'apps/web/app/utils/cart.ts', content: 'export function validateQuantity() {}' },
    ],
    workspaceDir: 'apps/web',
    isNuxt: true,
    provider: llm,
    runner: fake,
    io: {
      read: async (path) => {
        const value = files.get(path)
        if (value === undefined) throw new Error(`ENOENT ${path}`)
        return value
      },
      write: async (path, content) => {
        writes.push(path)
        files.set(path, content)
      },
      remove: async (path) => {
        files.delete(path)
      },
    },
    repoRoot: '/repo',
    maxAttempts: 3,
    clock: () => 1000,
    ...extra,
  }
  return { input, files, writes, prompts, calls }
}

describe('fixImports', () => {
  const sources = [
    { path: 'apps/web/app/utils/cart.ts', specifier: '../../app/utils/cart' },
    {
      path: 'apps/web/app/components/CartItemRow.vue',
      specifier: '../../app/components/CartItemRow.vue',
    },
    { path: 'apps/web/app/composables/useCart.ts', specifier: '../../app/composables/useCart' },
  ]

  it.each([
    [
      "import X from '~/app/components/CartItemRow.vue'",
      "import X from '../../app/components/CartItemRow.vue'",
    ],
    ["import { a } from '~/utils/cart'", "import { a } from '../../app/utils/cart'"],
    ['import { a } from "../app/utils/cart.ts"', 'import { a } from "../../app/utils/cart"'],
    ["vi.mock('@/composables/useCart')", "vi.mock('../../app/composables/useCart')"],
    [
      "const m = await import('./useCart')",
      "const m = await import('../../app/composables/useCart')",
    ],
  ])('%s', (line, expected) => {
    expect(fixImports(line, sources).code).toBe(expected)
  })

  it.each([
    "import { it } from 'vitest'",
    "import { mountSuspended } from '@nuxt/test-utils/runtime'",
    "import { clearNuxtState } from '#imports'",
    "import { a } from '../../app/utils/cart'",
    "import { x } from '~/utils/unknown'",
  ])('leaves %s alone', (line) => {
    expect(fixImports(line, sources)).toEqual({ code: line, fixed: [] })
  })

  it('does not guess between two sources with the same file name', () => {
    const twin = [...sources, { path: 'apps/web/app/lib/cart.ts', specifier: '../../app/lib/cart' }]
    expect(fixImports("import { a } from './cart'", twin).fixed).toEqual([])
    expect(fixImports("import { a } from '~/lib/cart'", twin).code).toBe(
      "import { a } from '../../app/lib/cart'",
    )
  })
})

describe('parseCodeAnswer', () => {
  it('takes the code block and keeps quotes and backticks intact', () => {
    const file = `it('[REQ-001:AC1] x', () => expect(w.get('[data-testid="qty"]').text()).toBe(\`a\`))`
    expect(parseCodeAnswer(`text\n\`\`\`typescript\n${file}\n\`\`\`\n`)).toEqual({
      code: file,
      suspectedBug: '',
    })
  })

  it('reads SUSPECTED_BUG outside the code block only', () => {
    const answer =
      '```ts\n// SUSPECTED_BUG: not this\nit("[REQ-001:AC1]", () => {})\n```\nSUSPECTED_BUG: AC2 is violated'
    expect(parseCodeAnswer(answer).suspectedBug).toBe('AC2 is violated')
    expect(parseCodeAnswer('```ts\nit("x", () => {})\n```').suspectedBug).toBe('')
  })

  it('rejects answers without test code', () => {
    expect(() => parseCodeAnswer('Sorry, I cannot help.')).toThrow(
      'the answer contains no test code',
    )
  })
})

describe('generateTests', () => {
  it('designs, writes, verifies and accepts a test that kills mutants', async () => {
    const { input, files, writes, prompts, calls } = setup([DESIGN, code(GOOD)])
    const report = await generateTests(input)

    expect(report).toMatchObject({
      accepted: true,
      requirement: 'REQ-001',
      provider: 'fake:model',
      testFile: 'apps/web/test/generated/REQ-001.test.ts',
      designFile: 'test-design/REQ-001.md',
      uncoveredCriteria: [],
      attempts: [{ attempt: 1, stage: 'done', passed: true }],
      mutation: { killed: 1, total: 2, score: 50 },
    })
    expect(files.get('apps/web/test/generated/REQ-001.test.ts')).toBe(`${GOOD}\n`)
    expect(files.get('test-design/REQ-001.md')).toContain(
      '| 1 | AC1 | 경계값 | accepts 1 | 1 | ok |',
    )
    expect(calls).toEqual([
      'npm run typecheck',
      'npx vitest run test/generated/REQ-001.test.ts --reporter=default --reporter=json --outputFile.json=reports/testgen/vitest.json',
      'npx stryker run stryker.testgen.json',
    ])
    // Temporary configs are removed again; the Stryker config isolates the generated test.
    expect(files.has('apps/web/vitest.testgen.config.ts')).toBe(false)
    expect(files.has('apps/web/stryker.testgen.json')).toBe(false)
    expect(writes).toContain('apps/web/vitest.testgen.config.ts')
    // The design step asks for structured output; the code prompt gets the exact import path.
    expect(prompts[0]?.schema).toBeDefined()
    expect(prompts[1]?.prompt).toContain("import from '../../app/utils/cart'")
    expect(prompts[1]?.prompt).toContain('mountSuspended')
  })

  it('feeds a failing run back to the model and accepts the fixed file', async () => {
    const { input, prompts } = setup([DESIGN, code(GOOD), code(GOOD)], { test: [1, 0] })
    const report = await generateTests(input)

    expect(report.accepted).toBe(true)
    expect(report.attempts.map((a) => [a.attempt, a.stage, a.passed])).toEqual([
      [1, 'test', false],
      [2, 'done', true],
    ])
    expect(prompts[2]?.prompt).toContain('failed the test check')
    expect(prompts[2]?.prompt).toContain('AssertionError: expected 1 to be 2')
    expect(prompts[2]?.prompt).toContain('Do not change an expected value just to match')
  })

  it('rejects tests that kill no mutant and removes the file but keeps the design', async () => {
    const { input, files } = setup([DESIGN, code(GOOD), code(GOOD), code(GOOD)], {
      kills: [['Survived'], ['NoCoverage'], ['Survived', 'Survived']],
    })
    const report = await generateTests(input)

    expect(report.accepted).toBe(false)
    expect(report.attempts.map((a) => a.stage)).toEqual(['mutation', 'mutation', 'mutation'])
    expect(report.attempts[0]?.output).toContain('kill none of 1 mutants')
    expect(files.has('apps/web/test/generated/REQ-001.test.ts')).toBe(false)
    expect(files.has('test-design/REQ-001.md')).toBe(true)
    expect(report.mutation).toEqual({ killed: 0, total: 2, score: 0 })
  })

  it('retries a malformed design answer', async () => {
    const { input } = setup(['not json', DESIGN, code(GOOD)])
    const report = await generateTests(input)

    expect(report.accepted).toBe(true)
    expect(report.attempts[0]).toMatchObject({ attempt: 1, stage: 'design', passed: false })
  })

  it('gives up without code when no design is usable', async () => {
    const wrongCriterion = JSON.stringify({
      cases: [
        {
          criterion: 'AC9',
          technique: 'boundary-value',
          description: 'x',
          input: '',
          expected: 'y',
        },
      ],
    })
    const { input, calls } = setup(['{}', wrongCriterion, 'nope'])
    const report = await generateTests(input)

    expect(report).toMatchObject({
      accepted: false,
      design: null,
      uncoveredCriteria: ['AC1', 'AC2'],
    })
    expect(report.attempts).toHaveLength(3)
    expect(calls).toEqual([])
  })

  it('records criteria the design left uncovered', async () => {
    const onlyAc1 = JSON.stringify({
      cases: [
        {
          criterion: 'AC1',
          technique: 'equivalence-partitioning',
          description: 'x',
          input: '5',
          expected: 'ok',
        },
      ],
    })
    const { input, files } = setup([onlyAc1, code(GOOD)])
    const report = await generateTests(input)

    expect(report.uncoveredCriteria).toEqual(['AC2'])
    expect(files.get('test-design/REQ-001.md')).toContain('설계에 케이스가 없는 수용 기준: AC2')
  })

  it.each([
    [GOOD.replace(/\[REQ-001:AC\d\] /g, ''), 'no test title references [REQ-001:ACn]'],
    [GOOD.replace("it('[REQ-001:AC1]", "it.only('[REQ-001:AC1]"), 'forbidden construct'],
    [`${GOOD}\nit('[REQ-001:AC1] snap', () => expect(1).toMatchSnapshot())`, 'forbidden construct'],
  ])('rejects invalid code before running it (%#)', async (bad, message) => {
    const { input, calls } = setup([DESIGN, code(bad), code(GOOD)])
    const report = await generateTests(input)

    expect(report.attempts[0]).toMatchObject({ stage: 'code', passed: false })
    expect(report.attempts[0]?.output).toContain(message)
    expect(report.accepted).toBe(true)
    expect(calls[0]).toBe('npm run typecheck')
  })

  it('stops when the model keeps the failing file and reports an implementation bug', async () => {
    const { input } = setup(
      [DESIGN, code(GOOD), code(GOOD, '0 is accepted although AC2 forbids it')],
      {
        test: [1],
      },
    )
    const report = await generateTests(input)

    expect(report.accepted).toBe(false)
    expect(report.attempts.at(-1)?.output).toBe(
      'suspected implementation bug: 0 is accepted although AC2 forbids it',
    )
  })

  it('ignores a "suspected bug" when the model changed the file (it fixed its own mistake)', async () => {
    const changed = GOOD.replace('accepts 1', 'accepts one')
    const { input } = setup([DESIGN, code(GOOD), code(changed, 'unterminated string in my test')], {
      test: [1, 0],
    })
    const report = await generateTests(input)

    expect(report.accepted).toBe(true)
    expect(report.attempts.map((a) => a.stage)).toEqual(['test', 'done'])
    expect(report.attempts[1]?.code).toBe(`${changed}\n`)
  })

  it('repairs wrong import paths before running the test', async () => {
    const wrongPath = GOOD.replace("'../../app/utils/cart'", "'~/app/utils/cart'")
    const { input, files } = setup([DESIGN, code(wrongPath)])
    const report = await generateTests(input)

    expect(report.accepted).toBe(true)
    expect(files.get('apps/web/test/generated/REQ-001.test.ts')).toContain(
      "from '../../app/utils/cart'",
    )
  })

  it('salvages the passing tests and reports the failing ones for review', async () => {
    const mixed = `import { expect, it } from 'vitest'
import { validateQuantity } from '../../app/utils/cart'
it('[REQ-001:AC1] accepts 1', () => expect(validateQuantity(1).ok).toBe(true))
it('[REQ-001:AC2] rejects 0', () => {
  expect(validateQuantity(0).ok).toBe(true)
})`
    const outcome = { passed: ['[REQ-001:AC1] accepts 1'], failed: ['[REQ-001:AC2] rejects 0'] }
    const { input, files } = setup([DESIGN, code(mixed), code(mixed), code(mixed)], {
      test: [1, 1, 1, 0],
      outcomes: [outcome, outcome, outcome, { passed: outcome.passed, failed: [] }],
    })
    const report = await generateTests(input)

    expect(report.accepted).toBe(true)
    expect(report.droppedTests).toEqual([
      {
        title: '[REQ-001:AC2] rejects 0',
        failure: 'AssertionError: [REQ-001:AC2] rejects 0 failed',
      },
    ])
    expect(report.attempts.map((a) => a.stage)).toEqual(['test', 'test', 'test', 'salvage'])
    const kept = files.get('apps/web/test/generated/REQ-001.test.ts') ?? ''
    expect(kept).toContain('[REQ-001:AC1] accepts 1')
    expect(kept).not.toContain('[REQ-001:AC2]')
  })

  it('does not salvage when every test failed', async () => {
    const outcome = { passed: [], failed: ['[REQ-001:AC1] accepts 1', '[REQ-001:AC2] rejects 0'] }
    const { input } = setup([DESIGN, code(GOOD), code(GOOD), code(GOOD)], {
      test: [1, 1, 1],
      outcomes: [outcome, outcome, outcome],
    })
    const report = await generateTests(input)

    expect(report.accepted).toBe(false)
    expect(report.attempts.map((a) => a.stage)).toEqual(['test', 'test', 'test'])
    expect(report.droppedTests).toEqual([])
  })

  describe('incident mode', () => {
    const INC = { ...REQ, id: 'INC-2026-007', title: '소수 수량 허용' }
    const REPRO = `import { expect, it } from 'vitest'
import { validateQuantity } from '../../app/utils/cart'
it('@INC-2026-007 rejects 1.5', () => expect(validateQuantity(1.5).ok).toBe(false))`
    const failing = { passed: [], failed: ['@INC-2026-007 rejects 1.5'] }

    it('accepts a reproduction that fails on the current code with an assertion', async () => {
      const { input, files, calls, prompts } = setup(
        [DESIGN, code(REPRO)],
        { test: [1], outcomes: [failing] },
        {
          requirement: INC,
          subject: { kind: 'incident', expect: 'fail' },
        },
      )
      const report = await generateTests(input)

      expect(report).toMatchObject({
        accepted: true,
        testFile: 'apps/web/test/regression/INC-2026-007.test.ts',
      })
      expect(files.get('apps/web/test/regression/INC-2026-007.test.ts')).toContain('@INC-2026-007')
      expect(calls.some((c) => c.includes('stryker'))).toBe(false)
      expect(prompts[0]?.prompt).toContain('## Production incident INC-2026-007')
      expect(prompts[1]?.prompt).toContain('This incident is NOT fixed yet')
      expect(prompts[1]?.prompt).toContain('Start every test title with "@INC-2026-007 "')
    })

    it('rejects a reproduction that passes, and one that is broken', async () => {
      const broken = {
        ...failing,
        message: "TypeError: Cannot read properties of undefined (reading 'ok')",
      }
      const { input } = setup(
        [DESIGN, code(REPRO), code(REPRO), code(REPRO)],
        {
          test: [0, 1, 1],
          outcomes: [{ passed: ['@INC-2026-007 rejects 1.5'], failed: [] }, broken, broken],
        },
        { requirement: INC, subject: { kind: 'incident', expect: 'fail' } },
      )
      const report = await generateTests(input)

      expect(report.accepted).toBe(false)
      expect(report.attempts[0]?.output).toContain('do not reproduce the incident')
      expect(report.attempts[1]?.output).toContain(
        'the tests are broken rather than failing on the bug',
      )
    })

    it('requires @INC titles', async () => {
      const { input } = setup(
        [DESIGN, code(GOOD), code(REPRO)],
        { test: [1], outcomes: [failing] },
        {
          requirement: INC,
          subject: { kind: 'incident', expect: 'fail' },
        },
      )
      const report = await generateTests(input)

      expect(report.attempts[0]?.output).toContain('no test title references @INC-2026-007')
      expect(report.accepted).toBe(true)
    })

    it('verifies a fixed incident like a requirement (pass + mutation)', async () => {
      const { input, calls } = setup(
        [DESIGN, code(REPRO)],
        {},
        {
          requirement: INC,
          subject: { kind: 'incident', expect: 'pass' },
        },
      )
      const report = await generateTests(input)

      expect(report.accepted).toBe(true)
      expect(calls.at(-1)).toBe('npx stryker run stryker.testgen.json')
    })
  })

  it('reports typecheck failures and invalid code answers', async () => {
    const { input } = setup([DESIGN, 'Sorry, I cannot help.', code(GOOD), code(GOOD)], {
      typecheck: [2, 0],
    })
    const report = await generateTests(input)

    expect(report.attempts.map((a) => a.stage)).toEqual(['code', 'typecheck', 'done'])
    expect(report.attempts[1]?.output).toContain('error TS2307')
  })

  it('skips mutation when asked', async () => {
    const { input, calls } = setup([DESIGN, code(GOOD)], {}, { skipMutation: true })
    const report = await generateTests(input)

    expect(report).toMatchObject({ accepted: true, mutation: null })
    expect(calls).toHaveLength(2)
  })

  it('accepts a fenced design and an unfenced code answer', async () => {
    const { input } = setup(['```json\n' + DESIGN + '\n```', GOOD])
    const report = await generateTests(input)
    expect(report.accepted).toBe(true)
  })
})
