import { readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { faultCatalogSchema } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'

// Through the workspace link, so the repository is found from Stryker's sandbox as well.
const ROOT = resolve(dirname(createRequire(import.meta.url).resolve('@aqf/core')), '../../..')

// The repository's own fault catalog (evals/blackbox/faults.yaml) stays valid and in step with
// the sample shop's requirements.
const catalog = faultCatalogSchema.parse(
  parseYaml(await readFile(join(ROOT, 'evals/blackbox/faults.yaml'), 'utf8')),
)
const requirements = new Map<string, string>()
for (const file of await readdir(join(ROOT, 'requirements'))) {
  const match = /^(REQ-\d+)\.md$/.exec(file)
  if (match?.[1])
    requirements.set(match[1], await readFile(join(ROOT, 'requirements', file), 'utf8'))
}

describe('evals/blackbox/faults.yaml', () => {
  it('has twenty faults with held-out, intermittent and spec-gap cases', () => {
    expect(catalog.faults.map((f) => f.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`),
    )
    expect(catalog.faults.filter((f) => f.heldOut).map((f) => f.id)).toEqual(['F06', 'F13', 'F18'])
    expect(catalog.faults.find((f) => f.kind === 'intermittent')?.expected).toBe('suspected')
    expect(catalog.faults.find((f) => f.kind === 'spec-gap')?.expected).toBe('spec-question')
  })

  it('every fault refers to an existing requirement and acceptance criterion', () => {
    for (const fault of catalog.faults) {
      const [id, ac] = fault.ref.split(':')
      const text = requirements.get(id ?? '')
      expect(text, fault.id).toBeDefined()
      if (ac) expect(text, fault.id).toContain(`- ${ac}:`)
    }
  })

  it('targets the declared sample-shop environment', async () => {
    expect(catalog.target.environment).toBe('sample-shop')
    expect(await readFile(join(ROOT, 'qa.config.ts'), 'utf8')).toContain("name: 'sample-shop'")
  })
})
