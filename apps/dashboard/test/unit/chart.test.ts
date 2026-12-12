import { describe, expect, it } from 'vitest'
import { chartPoints, linePath, thresholdY, type ChartBox } from '../../app/utils/chart'

// 100×100 box with 0 padding: x = index × step, y = 100 − value.
const BOX: ChartBox = { width: 100, height: 100, min: 0, max: 100, padding: 0 }

describe('chartPoints', () => {
  it('spreads values evenly and maps the range to the height', () => {
    expect(chartPoints([0, 50, 100], BOX).map(({ x, y }) => [x, y])).toEqual([
      [0, 100],
      [50, 50],
      [100, 0],
    ])
  })

  it('respects padding', () => {
    const points = chartPoints([0, 100], { ...BOX, padding: 10 })
    expect(points.map(({ x, y }) => [x, y])).toEqual([
      [10, 90],
      [90, 10],
    ])
  })

  it('centres a single value and clamps values outside the range', () => {
    expect(chartPoints([150], BOX)).toEqual([{ x: 50, y: 0, value: 150, index: 0 }])
    expect(chartPoints([-5], BOX)[0]?.y).toBe(100)
  })

  it('skips missing values but keeps their slot', () => {
    expect(chartPoints([10, null, 30], BOX).map((p) => [p.index, p.x])).toEqual([
      [0, 0],
      [2, 100],
    ])
  })

  it('does not divide by zero when min equals max', () => {
    expect(chartPoints([5], { ...BOX, min: 5, max: 5 })[0]?.y).toBe(100)
  })
})

describe('linePath', () => {
  it('draws a continuous line', () => {
    expect(linePath([0, 50, 100], BOX)).toBe('M0 100 L50 50 L100 0')
  })

  it('breaks the line at a missing value', () => {
    expect(linePath([10, 20, null, 40, 50], BOX)).toBe('M0 90 L25 80 M75 60 L100 50')
  })

  it('is empty without values', () => {
    expect(linePath([], BOX)).toBe('')
    expect(linePath([null], BOX)).toBe('')
  })
})

describe('thresholdY', () => {
  it('places a reference value on the y axis', () => {
    expect(thresholdY(60, BOX)).toBe(40)
    expect(thresholdY(80, { ...BOX, padding: 10 })).toBe(26)
  })
})
