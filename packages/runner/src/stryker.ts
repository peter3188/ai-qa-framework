import { join, sep } from 'node:path'
import { z } from 'zod'
import { mutantStatusSchema, mutationRunSchema, type MutationRun } from '@aqf/core'

/** The parts of Stryker's `json` reporter output (mutation-testing-report-schema) we use. */
const strykerJsonSchema = z.object({
  files: z.record(
    z.string(),
    z.object({
      mutants: z.array(
        z.object({
          mutatorName: z.string(),
          replacement: z.string().optional(),
          status: z.string(),
          location: z.object({ start: z.object({ line: z.number() }) }),
        }),
      ),
    }),
  ),
})

/**
 * Converts a Stryker JSON report. File keys are relative to the workspace Stryker ran in.
 * Unknown statuses are reported as `Pending` (not counted in the score).
 */
export function fromStrykerJson(input: unknown, options: { workspaceDir: string }): MutationRun {
  const report = strykerJsonSchema.parse(input)
  const known = new Set<string>(mutantStatusSchema.options)
  return mutationRunSchema.parse({
    tool: 'stryker',
    files: Object.entries(report.files)
      .map(([file, { mutants }]) => ({
        path: join(options.workspaceDir, file).split(sep).join('/'),
        mutants: mutants.map((m) => ({
          line: Math.max(1, m.location.start.line),
          status: known.has(m.status) ? m.status : 'Pending',
          mutator: m.mutatorName,
          ...(m.replacement === undefined ? {} : { replacement: m.replacement }),
        })),
      }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  })
}

/** `packages/core/reports/mutation/mutation.json` → `packages/core` */
export const strykerWorkspaceOf = (reportPath: string) =>
  reportPath.split(/[\\/]/).slice(0, -3).join('/')
