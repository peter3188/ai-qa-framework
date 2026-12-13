import { z } from 'zod'

/** One entry of `git diff --name-status`. */
export const changedFileSchema = z.object({
  path: z.string().min(1),
  status: z.enum(['added', 'modified', 'deleted', 'renamed', 'copied', 'other']),
  /** Previous path for renames / copies. */
  oldPath: z.string().optional(),
})

export type ChangedFile = z.output<typeof changedFileSchema>

/** Git access used by impact analysis. Implementations wrap the git CLI (or a fake in tests). */
export interface GitClient {
  /** Files changed between the merge base of `base` and `head`, and `head`. */
  changedFiles(base: string, head: string): Promise<ChangedFile[]>
  /** `git diff -U0` between the merge base of `base` and `head`, and `head`. */
  unifiedDiff(base: string, head: string): Promise<string>
  /** File content at a commit; undefined when the file does not exist there. */
  fileAt?(ref: string, path: string): Promise<string | undefined>
}

export const selectionModeSchema = z.enum(['all', 'selected', 'none'])

export const impactReportSchema = z.object({
  generatedAt: z.string(),
  base: z.string(),
  head: z.string(),
  changedFiles: z.array(changedFileSchema),
  /** Reasons that forced a full run. Empty when the selection is trusted. */
  fullRunReasons: z.array(z.object({ file: z.string(), reason: z.string() })),
  unit: z.object({
    mode: selectionModeSchema,
    projects: z.array(
      z.object({
        /** Workspace directory, relative to the repository root. */
        dir: z.string(),
        mode: selectionModeSchema,
        /** Selected test files, relative to `dir`. */
        tests: z.array(z.string()),
      }),
    ),
  }),
  e2e: z.object({
    mode: selectionModeSchema,
    projects: z.array(
      z.object({
        dir: z.string(),
        mode: selectionModeSchema,
        /** Selected spec files, relative to `dir`. */
        specs: z.array(z.string()),
      }),
    ),
    /** Why E2E specs were (not) selected, in plain words. */
    reasons: z.array(z.string()),
  }),
  /** Requirements whose `components` match an affected file. */
  requirements: z.array(z.object({ id: z.string(), files: z.array(z.string()) })),
  /** Every file reached from the changed files through the dependency graph. */
  affectedFiles: z.array(z.string()),
})

export type SelectionMode = z.output<typeof selectionModeSchema>
export type ImpactReport = z.output<typeof impactReportSchema>

/** Runs an external command (vitest, playwright, npm). Implementations stream output. */
export interface ProcessRunner {
  /** Resolves with the exit code; never rejects for a non-zero exit. */
  run(command: string, args: readonly string[], options: { cwd: string }): Promise<number>
  /** Like `run`, but collects stdout + stderr (truncated to the last 64 KiB) instead of streaming. */
  capture(
    command: string,
    args: readonly string[],
    options: { cwd: string },
  ): Promise<{ code: number; output: string }>
}
