import {
  oracleResultSchema,
  type Oracle,
  type OracleInput,
  type OracleResult,
  type Verdict,
} from '@aqf/core'

/** Runs every oracle on one transition and validates the results against the core schema. */
export async function checkAll(
  oracles: readonly Oracle[],
  input: OracleInput,
): Promise<OracleResult[]> {
  const results: OracleResult[] = []
  for (const oracle of oracles) {
    for (const result of await oracle.check(input)) results.push(oracleResultSchema.parse(result))
  }
  return results
}

export interface Reproduction {
  attempts: number
  reproduced: number
}

/**
 * The verdict of one oracle result (docs/blackbox-qa.md §5.3, ADR-025). `confirmed` needs a
 * deterministic oracle whose expectation comes from a requirement or a generic rule, and a replay
 * without the LLM that reproduced it every time. Everything else that failed is `suspected`.
 */
export function verdictOf(result: OracleResult, reproduction?: Reproduction): Verdict {
  if (result.passed) return 'pass'
  if (result.environmentError) return 'not-verified'
  // The requirement does not decide the case: a question for the planner, never a defect.
  if (result.oracle === 'spec-question') return 'spec-question'
  const trustedSource = result.source === 'generic' || /^REQ-\d+/.test(result.source)
  const reproducedEveryTime =
    reproduction !== undefined &&
    reproduction.attempts > 0 &&
    reproduction.reproduced === reproduction.attempts
  return result.deterministic && trustedSource && reproducedEveryTime ? 'confirmed' : 'suspected'
}

/** Same oracle, same abstract state, same symptom (numbers ignored) → one finding. */
export function findingKey(result: OracleResult, state: string): string {
  return [result.oracle, state, result.actual.replaceAll(/\d+/g, '#')].join('|')
}
