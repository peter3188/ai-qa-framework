import { describe, expect, it } from 'vitest'
import { defineQaConfig, qaConfigSchema } from '../src/public.ts'

// The published package's API: what a project's qa.config.ts imports (docs/adoption.md).
describe('public API', () => {
  it('validates settings and fills in the documented defaults', () => {
    const config = defineQaConfig({ incidentsDir: 'inc' })
    expect(config.incidentsDir).toBe('inc')
    expect(config.requirementsDir).toBe('requirements')
    expect(config.gate.diffCoverage).toBe(80)
    expect(qaConfigSchema.parse({})).toEqual(defineQaConfig({}))
  })

  it('rejects invalid settings', () => {
    expect(() => defineQaConfig({ incidentsDir: '' })).toThrow()
  })
})
