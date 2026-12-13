import { mutationRunSchema, type MutationRun } from '@aqf/core'
import { children, num, parseXml, text } from './xml.ts'

type Status = MutationRun['files'][number]['mutants'][number]['status']

const STATUS: Record<string, Status> = {
  KILLED: 'Killed',
  SURVIVED: 'Survived',
  NO_COVERAGE: 'NoCoverage',
  TIMED_OUT: 'Timeout',
  MEMORY_ERROR: 'RuntimeError',
  RUN_ERROR: 'RuntimeError',
  NON_VIABLE: 'CompileError',
}

/**
 * Converts PIT `mutations.xml` (Android/JVM). PIT names files by package and source file
 * (`com.example.cart.Cart` + `Cart.kt`); `sourceRoot` (repository-relative, e.g.
 * `apps/sample-android/app/src/main/java`) turns that into a repository path.
 */
export function fromPitXml(xml: string, options: { sourceRoot: string }): MutationRun {
  const root = children(parseXml(xml), 'mutations')[0]
  if (!root) throw new Error('not a PIT mutations.xml (no <mutations>)')
  const files = new Map<string, MutationRun['files'][number]['mutants']>()
  for (const mutation of children(root, 'mutation')) {
    const status = (mutation as Record<string, unknown>).status
    const mutatedClass = text(mutation, 'mutatedClass') ?? ''
    const sourceFile = text(mutation, 'sourceFile') ?? ''
    const packagePath = mutatedClass.split('.').slice(0, -1).join('/')
    const path = [options.sourceRoot.replace(/\/+$/, ''), packagePath, sourceFile]
      .filter(Boolean)
      .join('/')
    const mutator = (text(mutation, 'mutator') ?? 'unknown').split('.').pop() ?? 'unknown'
    const list = files.get(path) ?? []
    list.push({
      line: Math.max(1, num(text(mutation, 'lineNumber'), 1)),
      status: STATUS[typeof status === 'string' ? status : ''] ?? 'Pending',
      mutator,
    })
    files.set(path, list)
  }
  return mutationRunSchema.parse({
    tool: 'pit',
    files: [...files.entries()]
      .map(([path, mutants]) => ({ path, mutants }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  })
}
