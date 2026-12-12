import { z } from 'zod'

/**
 * Quality Gate thresholds. Defaults mirror docs/qa-strategy.md §5.1.
 * Changing a default requires updating that document in the same PR.
 */
export const gateThresholdsSchema = z.object({
  diffCoverage: z.number().min(0).max(100).default(80),
  maxCoverageDropPercentPoints: z.number().min(0).max(100).default(1),
  mutationScoreBreak: z.number().min(0).max(100).default(60),
  mutationScoreTarget: z.number().min(0).max(100).default(75),
})

export const qaConfigSchema = z.object({
  requirementsDir: z.string().min(1).default('requirements'),
  incidentsDir: z.string().min(1).default('incidents'),
  baseBranch: z.string().min(1).default('main'),
  gate: gateThresholdsSchema.default(() => gateThresholdsSchema.parse({})),
})

export type QaConfigInput = z.input<typeof qaConfigSchema>
export type QaConfig = z.output<typeof qaConfigSchema>

/** Typed helper for `qa.config.ts`. Validates and fills defaults. */
export function defineQaConfig(input: QaConfigInput = {}): QaConfig {
  const config = qaConfigSchema.parse(input)
  if (config.gate.mutationScoreBreak > config.gate.mutationScoreTarget) {
    throw new Error('gate.mutationScoreBreak must not exceed gate.mutationScoreTarget')
  }
  return config
}
