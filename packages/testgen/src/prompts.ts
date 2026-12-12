import type { TestDesign } from '@aqf/core'
import type { Criterion } from './design.ts'

export interface PromptContext {
  requirementId: string
  title: string
  criteria: readonly Criterion[]
  /** Raw requirement document. */
  requirementText: string
  /** Source files under test with the exact specifier the test must import them with. */
  sources: readonly { path: string; specifier: string; content: string }[]
  example?: { path: string; content: string }
  testFile: string
  isNuxt: boolean
  /** `requirement` (default) or `incident` (regression test for a production incident). */
  kind?: 'requirement' | 'incident'
  /** `fail`: the incident is not fixed yet, so the tests must fail on the current code. */
  expect?: 'pass' | 'fail'
}

const MAX_SOURCE = 12_000
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}\n/* … truncated … */` : text

export const SYSTEM_PROMPT = `You are a senior QA engineer writing automated tests for a TypeScript project.
Rules you must follow:
- Expected values come from the requirement's acceptance criteria, never from reading the implementation.
- Tests are deterministic: no real time, randomness or network.
- Test each criterion where its behaviour is implemented: call pure functions and composables directly;
  use a component only to check what it renders or emits (a component that just forwards input does not validate it).
- Every test title starts with the reference the task asks for (requirement criterion or incident id).
- Never use .only, .skip, .todo or snapshots. Every test has at least one meaningful assertion.
- Use Vitest 4 APIs imported from 'vitest' (describe, it, expect, vi, beforeEach).
- When a JSON schema is requested, answer with JSON only; when code is requested, answer with one ts code block.`

function sourcesBlock(ctx: PromptContext): string {
  return ctx.sources
    .map(
      (s) =>
        `### ${s.path} (import from '${s.specifier}')\n\`\`\`\n${clip(s.content, MAX_SOURCE)}\n\`\`\``,
    )
    .join('\n\n')
}

/** How test titles must start, per subject. */
export function titleRule(ctx: PromptContext): string {
  return ctx.kind === 'incident'
    ? `Start every test title with "@${ctx.requirementId} " followed by what it checks, e.g. "@${ctx.requirementId} rejects 1.5".`
    : `Start every test title with "[${ctx.requirementId}:ACn] " where ACn is the criterion it verifies, e.g. "[${ctx.requirementId}:AC1] ...".`
}

function goal(ctx: PromptContext): string {
  if (ctx.kind !== 'incident') return ''
  return ctx.expect === 'fail'
    ? '\nThis incident is NOT fixed yet. Assert the expected (correct) behaviour so that the tests FAIL on the current code because of the bug — with an assertion failure, not a broken test.'
    : '\nThis incident is fixed. The tests must pass and would have caught the bug: assert the expected behaviour precisely.'
}

function requirementBlock(ctx: PromptContext): string {
  const heading =
    ctx.kind === 'incident'
      ? `## Production incident ${ctx.requirementId}: ${ctx.title}\nExpected behaviour (criteria):`
      : `## Requirement ${ctx.requirementId}: ${ctx.title}`
  return [
    heading,
    ...ctx.criteria.map((c) => `- ${c.id}: ${c.text}`),
    '',
    'Full document:',
    '```markdown',
    clip(ctx.requirementText, 6000),
    '```',
  ].join('\n')
}

export function designPrompt(ctx: PromptContext): string {
  return `${requirementBlock(ctx)}

## Code under test
${sourcesBlock(ctx)}

## Task
Design test cases before writing any code. Cover every criterion with at least one case.${goal(ctx)}
Choose a technique per case: equivalence-partitioning, boundary-value, decision-table,
state-transition or error-guessing. Prefer boundary values (just inside / on / just outside) for ranges.
Write "input" and "expected" in plain words; "expected" must follow from the criterion text.
Return JSON: {"cases":[{"criterion":"AC1","technique":"boundary-value","description":"...","input":"...","expected":"..."}]}`
}

function environmentNotes(ctx: PromptContext): string {
  const notes = [
    `The test file is ${ctx.testFile}. Import the code under test with exactly the specifiers listed above.`,
  ]
  if (ctx.isNuxt) {
    notes.push(
      'Tests run in the Nuxt Vitest environment: Nuxt auto-imports (ref, computed, useState …) work inside the code under test.',
      "Mount Vue components with: import { mountSuspended } from '@nuxt/test-utils/runtime'; const wrapper = await mountSuspended(Component, { props: {...} }).",
      "Composables that use useState keep state between tests: import { clearNuxtState } from '#imports' and call clearNuxtState() in beforeEach.",
    )
  }
  return notes.map((n) => `- ${n}`).join('\n')
}

export function codePrompt(ctx: PromptContext, design: TestDesign): string {
  const example = ctx.example
    ? `\n## Existing test in this project (follow its style)\n### ${ctx.example.path}\n\`\`\`ts\n${clip(ctx.example.content, 6000)}\n\`\`\`\n`
    : ''
  return `${requirementBlock(ctx)}

## Code under test
${sourcesBlock(ctx)}
${example}
## Test design to implement (one or more tests per case)
\`\`\`json
${JSON.stringify(design.cases, null, 2)}
\`\`\`

## Environment
${environmentNotes(ctx)}

## Task
Write the complete test file. ${titleRule(ctx)}${goal(ctx)}
Answer with the whole file inside ONE \`\`\`ts code block and nothing else.`
}

export function fixPrompt(
  ctx: PromptContext,
  design: TestDesign,
  previous: string,
  failure: { stage: string; output: string },
): string {
  return `${codePrompt(ctx, design)}

## Your previous file failed the ${failure.stage} check
\`\`\`ts
${previous}
\`\`\`
Output (tail):
\`\`\`
${failure.output.slice(-3000)}
\`\`\`

## Task
Fix the test file and return the complete corrected file.
Only fix problems of the test itself (imports, syntax, types, setup, API usage, weak assertions).
Do not change an expected value just to match what the implementation returns: an expected value may only
change if the requirement text supports the new value. If the failure shows that the implementation
violates the requirement, return the file unchanged and add one line after the code block:
SUSPECTED_BUG: <which criterion is violated and how>`
}
