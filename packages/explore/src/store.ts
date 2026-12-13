import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  explorationRunSchema,
  journalEventSchema,
  type ExplorationRun,
  type ExplorationStore,
  type JournalEvent,
} from '@aqf/core'

export interface FileStore extends ExplorationStore {
  readonly dir: string
  /** Absolute path of an artifact (Playwright writes screenshots and traces itself). */
  artifactPath(name: string): string
}

const safeName = (name: string) => basename(name).replaceAll(/[^\w.-]/g, '_')

/**
 * `<dir>/journal.ndjson` (append-only), `checkpoint.json` (replaced atomically), `run.json` and
 * `artifacts/` (docs/blackbox-qa.md §4.5). Every record is validated against the core schema.
 */
export async function createFileStore(dir: string): Promise<FileStore> {
  await mkdir(join(dir, 'artifacts'), { recursive: true })
  const writeAtomically = async (file: string, text: string) => {
    const temporary = join(dir, `.${file}.tmp`)
    await writeFile(temporary, text)
    await rename(temporary, join(dir, file))
  }
  return {
    dir,
    artifactPath: (name) => join(dir, 'artifacts', safeName(name)),
    async append(event: JournalEvent) {
      await appendFile(
        join(dir, 'journal.ndjson'),
        `${JSON.stringify(journalEventSchema.parse(event))}\n`,
      )
    },
    async saveCheckpoint(data: unknown) {
      await writeAtomically('checkpoint.json', `${JSON.stringify(data)}\n`)
    },
    async loadCheckpoint() {
      try {
        return JSON.parse(await readFile(join(dir, 'checkpoint.json'), 'utf8')) as unknown
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw error
      }
    },
    async saveArtifact(name: string, data: Uint8Array) {
      const file = safeName(name)
      await writeFile(join(dir, 'artifacts', file), data)
      return `artifacts/${file}`
    },
    async saveRun(run: ExplorationRun) {
      await writeAtomically(
        'run.json',
        `${JSON.stringify(explorationRunSchema.parse(run), null, 2)}\n`,
      )
    },
  }
}

/** Reads a journal back (resume and audit). */
export async function readJournal(dir: string): Promise<JournalEvent[]> {
  const text = await readFile(join(dir, 'journal.ndjson'), 'utf8')
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => journalEventSchema.parse(JSON.parse(line)))
}
