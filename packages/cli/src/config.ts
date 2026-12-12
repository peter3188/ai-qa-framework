import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { defineQaConfig, type QaConfig, type QaConfigInput } from '@aqf/core'

const CANDIDATES = ['qa.config.ts', 'qa.config.mjs', 'qa.config.js']

/** Loads `qa.config.ts` (run through Node's type stripping) or falls back to the defaults. */
export async function loadQaConfig(cwd: string): Promise<QaConfig> {
  for (const name of CANDIDATES) {
    const path = join(cwd, name)
    try {
      await access(path)
    } catch {
      continue
    }
    const module = (await import(pathToFileURL(path).href)) as { default?: QaConfigInput }
    return defineQaConfig(module.default ?? {})
  }
  return defineQaConfig()
}
