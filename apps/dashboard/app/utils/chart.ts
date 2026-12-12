/** Minimal SVG line-chart geometry for the trend charts (ADR-018: no chart library). */

export interface ChartBox {
  width: number
  height: number
  /** Value range on the y axis. */
  min: number
  max: number
  padding: number
}

export interface Point {
  x: number
  y: number
  value: number
  index: number
}

/** Positions of the non-null values; x spreads the series evenly, y grows upwards. */
export function chartPoints(values: readonly (number | null)[], box: ChartBox): Point[] {
  const span = box.max - box.min || 1
  const innerW = box.width - box.padding * 2
  const innerH = box.height - box.padding * 2
  const step = values.length > 1 ? innerW / (values.length - 1) : 0
  const points: Point[] = []
  values.forEach((value, index) => {
    if (value === null) return
    const clamped = Math.min(box.max, Math.max(box.min, value))
    points.push({
      x: round(box.padding + (values.length > 1 ? step * index : innerW / 2)),
      y: round(box.padding + innerH - ((clamped - box.min) / span) * innerH),
      value,
      index,
    })
  })
  return points
}

/** SVG path; a missing value (null) breaks the line instead of drawing through it. */
export function linePath(values: readonly (number | null)[], box: ChartBox): string {
  const points = chartPoints(values, box)
  return points
    .map((p, i) => {
      const previous = points[i - 1]
      const connected = previous !== undefined && previous.index === p.index - 1
      return `${connected ? 'L' : 'M'}${p.x} ${p.y}`
    })
    .join(' ')
}

/** y of a horizontal reference line (e.g. a Quality Gate threshold). */
export function thresholdY(value: number, box: ChartBox): number {
  return chartPoints([value], box)[0]?.y ?? box.height
}

function round(n: number): number {
  return Math.round(n * 10) / 10
}
