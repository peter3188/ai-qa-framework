import { z } from 'zod'

/** Stryker mutant states (mutation-testing-report-schema). */
export const mutantStatusSchema = z.enum([
  'Killed',
  'Survived',
  'NoCoverage',
  'Timeout',
  'CompileError',
  'RuntimeError',
  'Ignored',
  'Pending',
])

/** Normalized mutation result: one entry per mutated file, paths repository-relative. */
export const mutationRunSchema = z.object({
  tool: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      mutants: z.array(
        z.object({
          line: z.number().int().positive(),
          status: mutantStatusSchema,
          mutator: z.string(),
          replacement: z.string().optional(),
        }),
      ),
    }),
  ),
})

export type MutantStatus = z.output<typeof mutantStatusSchema>
export type MutationRun = z.output<typeof mutationRunSchema>
export type Mutant = MutationRun['files'][number]['mutants'][number]

/** Mutation score = detected / (detected + undetected); errors and ignored mutants do not count. */
export function mutationScore(mutants: readonly Pick<Mutant, 'status'>[]): {
  detected: number
  undetected: number
  score: number | null
} {
  const detected = mutants.filter((m) => m.status === 'Killed' || m.status === 'Timeout').length
  const undetected = mutants.filter(
    (m) => m.status === 'Survived' || m.status === 'NoCoverage',
  ).length
  const total = detected + undetected
  return {
    detected,
    undetected,
    score: total === 0 ? null : Math.round((detected / total) * 1000) / 10,
  }
}
