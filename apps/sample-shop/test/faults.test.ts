import { describe, expect, it } from 'vitest'
import { Faults, parseFaults } from '../server/lib/faults'

describe('parseFaults', () => {
  it('reads a comma-separated list and ignores anything that is not a fault id', () => {
    expect(parseFaults('F01, f07,,X1,F1,F123')).toEqual(['F01', 'F07', 'F123'])
    expect(parseFaults(undefined)).toEqual([])
    expect(parseFaults('')).toEqual([])
  })
})

describe('Faults', () => {
  it('is off by default and on for the listed faults only', () => {
    expect(new Faults().on('F01')).toBe(false)
    const faults = new Faults(['F07', 'F01'])
    expect(faults.on('F01')).toBe(true)
    expect(faults.on('F02')).toBe(false)
    expect(faults.list()).toEqual(['F01', 'F07'])
  })

  it('set replaces the active faults and the seed', () => {
    const faults = new Faults(['F01'])
    faults.set(['F02'], 7)
    expect(faults.list()).toEqual(['F02'])
    expect(faults.seed).toBe(7)
  })

  it('an intermittent fault fires with its probability and repeats for the same seed', () => {
    const draws = (seed: number) => {
      const faults = new Faults(['F19'], seed)
      return Array.from({ length: 200 }, () => faults.sometimes('F19', 0.3))
    }
    const first = draws(1)
    expect(draws(1)).toEqual(first)
    expect(draws(2)).not.toEqual(first)
    const rate = first.filter(Boolean).length / first.length
    expect(rate).toBeGreaterThan(0.2)
    expect(rate).toBeLessThan(0.4)
  })

  it('an inactive intermittent fault never fires', () => {
    const faults = new Faults([], 1)
    expect(Array.from({ length: 50 }, () => faults.sometimes('F19', 1)).some(Boolean)).toBe(false)
    expect(new Faults(['F19']).sometimes('F19', 0)).toBe(false)
    expect(new Faults(['F19']).sometimes('F19', 1)).toBe(true)
  })
})
