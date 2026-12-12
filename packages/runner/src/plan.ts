import type { ImpactReport } from '@aqf/core'

export type RunMode = 'shadow' | 'enforce'

export interface Step {
  command: string
  args: string[]
  /** Repository-relative working directory. */
  cwd: string
  label: string
}

/**
 * Turns an impact report into commands.
 * - shadow: run everything (the selection is only measured, see `qa impact verify`)
 * - enforce: run only what the selection kept
 */
export function planRun(report: ImpactReport, kind: 'unit' | 'e2e', mode: RunMode): Step[] {
  if (kind === 'unit') {
    if (mode === 'shadow') {
      return [
        { command: 'npm', args: ['run', 'test:unit'], cwd: '.', label: 'unit: all workspaces' },
      ]
    }
    return report.unit.projects.flatMap((p): Step[] => {
      if (p.mode === 'none') return []
      if (p.mode === 'all') {
        return [
          { command: 'npm', args: ['run', 'test:unit'], cwd: p.dir, label: `unit: ${p.dir} (all)` },
        ]
      }
      return [
        {
          command: 'npx',
          args: ['vitest', 'run', '--coverage', ...p.tests],
          cwd: p.dir,
          label: `unit: ${p.dir} (${p.tests.length} file(s))`,
        },
      ]
    })
  }

  return report.e2e.projects.flatMap((p): Step[] => {
    if (mode === 'shadow' || p.mode === 'all') {
      return [
        { command: 'npm', args: ['run', 'test:e2e'], cwd: p.dir, label: `e2e: ${p.dir} (all)` },
      ]
    }
    if (p.mode === 'none') return []
    return [
      {
        command: 'npx',
        args: ['playwright', 'test', ...p.specs],
        cwd: p.dir,
        label: `e2e: ${p.dir} (${p.specs.length} spec(s))`,
      },
    ]
  })
}
