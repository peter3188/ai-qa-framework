import { parseArgs } from 'node:util'
import { reqLint, type CommandResult } from './commands/req-lint.ts'
import { trace } from './commands/trace.ts'

export const HELP = `qa — AI-QA Framework CLI

Usage:
  qa req lint [--dir requirements]
  qa trace --vitest <report.json>... --playwright <report.json>...
           [--dir requirements] [--out reports/trace] [--summary <file>] [--strict]

Commands:
  req lint   Validate requirement files (frontmatter, acceptance criteria, ids)
  trace      Map test results to requirements and write trace.json / trace.md
`

/** Parses argv and runs a command. Kept free of process.* so it can be unit tested. */
export async function run(argv: readonly string[], cwd: string): Promise<CommandResult> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      dir: { type: 'string', default: 'requirements' },
      vitest: { type: 'string', multiple: true, default: [] },
      playwright: { type: 'string', multiple: true, default: [] },
      out: { type: 'string', default: 'reports/trace' },
      summary: { type: 'string' },
      strict: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })

  const [command, sub] = positionals
  if (values.help || !command) return { exitCode: values.help ? 0 : 1, stdout: HELP }

  if (command === 'req' && sub === 'lint') return reqLint({ cwd, dir: values.dir })

  if (command === 'trace') {
    if (values.vitest.length === 0 && values.playwright.length === 0) {
      return {
        exitCode: 1,
        stdout: `trace needs at least one --vitest or --playwright report\n\n${HELP}`,
      }
    }
    return trace({
      cwd,
      dir: values.dir,
      vitest: values.vitest,
      playwright: values.playwright,
      out: values.out,
      strict: values.strict,
      ...(values.summary ? { summary: values.summary } : {}),
    })
  }

  return { exitCode: 1, stdout: `unknown command: ${positionals.join(' ')}\n\n${HELP}` }
}
