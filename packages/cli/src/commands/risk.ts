import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GitClient } from '@aqf/core'
import { classifyRisk, countChangedLines, dependencyDiff, type RiskResult } from '@aqf/gate'
import { createGitClient } from '@aqf/impact'
import { loadQaConfig } from '../config.ts'
import type { CommandResult } from './req-lint.ts'

export interface RiskOptions {
  cwd: string
  base: string
  head: string
  title?: string
  labels?: string[]
  out: string
  summary?: string
  git?: GitClient
}

/** `qa risk` — low (auto-merge after CI) or high (a person decides); docs/qa-strategy.md §5.4. */
export async function risk(options: RiskOptions): Promise<CommandResult> {
  const config = await loadQaConfig(options.cwd)
  const git = options.git ?? createGitClient(options.cwd)
  const files = await git.changedFiles(options.base, options.head)
  const changedLines = countChangedLines(await git.unifiedDiff(options.base, options.head))

  const dependencyChanges: string[] = []
  for (const file of files.filter(
    (f) => f.path === 'package.json' || f.path.endsWith('/package.json'),
  )) {
    if (!git.fileAt) {
      // Cannot compare: assume the worst.
      dependencyChanges.push(`${file.path}: (비교 불가)`)
      continue
    }
    const before = await git.fileAt(options.base, file.oldPath ?? file.path)
    const after = await git.fileAt(options.head, file.path)
    for (const change of dependencyDiff(before, after))
      dependencyChanges.push(`${file.path}: ${change}`)
  }

  const result: RiskResult = classifyRisk(
    {
      files,
      changedLines,
      dependencyChanges,
      title: options.title ?? '',
      labels: options.labels ?? [],
    },
    config.autoMerge,
  )
  const markdown = [
    result.level === 'high'
      ? '### 🔴 위험도 높음 — 사람 확인 후 머지'
      : '### 🟢 위험도 낮음 — CI(Quality Gate) 통과 시 자동 머지',
    '',
    `변경 파일 ${files.length}개, ${changedLines}줄`,
    ...(result.reasons.length > 0 ? ['', ...result.reasons.map((r) => `- ${r}`)] : []),
    '',
  ].join('\n')

  const outDir = resolve(options.cwd, options.out)
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, 'risk.json'), `${JSON.stringify(result, null, 2)}\n`)
  await writeFile(join(outDir, 'risk.md'), markdown)
  if (options.summary) await appendFile(options.summary, markdown)
  return { exitCode: 0, stdout: markdown }
}
