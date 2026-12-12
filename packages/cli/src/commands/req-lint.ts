import { hasErrors, lintRequirements, loadRequirementFiles, type Issue } from '@aqf/requirements'

export interface CommandResult {
  exitCode: number
  stdout: string
}

export function formatIssues(issues: readonly Issue[]): string {
  return issues
    .map((i) => `${i.severity === 'error' ? '✖' : '⚠'} ${i.file}: ${i.message}`)
    .join('\n')
}

/** `qa req lint` — validates requirement files. Fails on errors, not on warnings. */
export async function reqLint(options: { cwd: string; dir: string }): Promise<CommandResult> {
  const files = await loadRequirementFiles(options.dir, options.cwd)
  const { requirements, issues } = lintRequirements(files)
  const errors = issues.filter((i) => i.severity === 'error').length
  const warnings = issues.length - errors
  const lines = [
    ...(issues.length > 0 ? [formatIssues(issues)] : []),
    `${requirements.length} requirement(s), ${errors} error(s), ${warnings} warning(s)`,
  ]
  return { exitCode: hasErrors(issues) ? 1 : 0, stdout: `${lines.join('\n')}\n` }
}
