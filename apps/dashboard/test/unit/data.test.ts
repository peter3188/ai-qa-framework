import { describe, expect, it, vi } from 'vitest'
import {
  DataError,
  loadIndex,
  loadRun,
  previousRun,
  selectRun,
  trendRuns,
} from '../../app/utils/data'
import { INDEX, RUNS, snapshotOf } from '../fixtures/data'

const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { statusCode: status })

describe('loadIndex', () => {
  it('fetches and validates index.json under the base URL', async () => {
    const fetcher = vi.fn(async () => INDEX)
    await expect(loadIndex(fetcher, '/aqf/')).resolves.toEqual(INDEX)
    expect(fetcher).toHaveBeenCalledWith('/aqf/data/index.json')
  })

  it('treats a missing index (404) as no data yet', async () => {
    await expect(loadIndex(async () => Promise.reject(httpError(404)), '/')).resolves.toBeNull()
  })

  it('also understands errors that carry `status` (fetch Response style)', async () => {
    await expect(loadIndex(async () => Promise.reject({ status: 404 }), '/')).resolves.toBeNull()
    await expect(loadIndex(async () => Promise.reject({ status: '404' }), '/')).rejects.toThrow(
      'index.json을 불러오지 못했습니다: [object Object]',
    )
    await expect(loadIndex(async () => Promise.reject(null), '/')).rejects.toThrow(
      'index.json을 불러오지 못했습니다: null',
    )
  })

  it('reports other fetch errors and invalid data', async () => {
    await expect(loadIndex(async () => Promise.reject(httpError(500)), '/')).rejects.toThrow(
      new DataError('index.json을 불러오지 못했습니다: HTTP 500'),
    )
    await expect(loadIndex(async () => ({ runs: 'x' }), '/')).rejects.toThrow(
      'index.json 형식이 올바르지 않습니다',
    )
  })
})

describe('loadRun', () => {
  it('fetches runs/<id>.json and validates it', async () => {
    const snapshot = snapshotOf(RUNS.latestMain)
    const fetcher = vi.fn(async () => snapshot)
    await expect(loadRun(fetcher, '/', '30-1')).resolves.toEqual(snapshot)
    expect(fetcher).toHaveBeenCalledWith('/data/runs/30-1.json')
  })

  it('encodes the id and rejects invalid snapshots', async () => {
    const fetcher = vi.fn(async () => ({}))
    await expect(loadRun(fetcher, '/', 'a/b')).rejects.toThrow(
      '실행 a/b의 형식이 올바르지 않습니다',
    )
    expect(fetcher).toHaveBeenCalledWith('/data/runs/a%2Fb.json')
    await expect(loadRun(async () => Promise.reject(new Error('down')), '/', 'x')).rejects.toThrow(
      '실행 x를 불러오지 못했습니다: down',
    )
  })

  it('rejects a snapshot whose run link is not https', async () => {
    const snapshot = snapshotOf(RUNS.latestMain)
    const unsafe = { ...snapshot, run: { ...snapshot.run, url: 'javascript:alert(1)' } }
    await expect(loadRun(async () => unsafe, '/', '30-1')).rejects.toBeInstanceOf(DataError)
  })
})

describe('selectRun', () => {
  it('uses the run named in the query', () => {
    expect(selectRun(INDEX, '29-1')).toBe(RUNS.pr)
  })

  it('falls back to the newest main run for unknown or missing ids', () => {
    expect(selectRun(INDEX, 'nope')).toBe(RUNS.latestMain)
    expect(selectRun(INDEX, ['29-1'])).toBe(RUNS.latestMain)
    expect(selectRun({ ...INDEX, runs: [RUNS.pr, RUNS.olderMain] }, undefined)).toBe(RUNS.olderMain)
  })

  it('falls back to the newest run when main has none', () => {
    expect(selectRun({ ...INDEX, runs: [RUNS.pr] }, undefined)).toBe(RUNS.pr)
    expect(selectRun({ ...INDEX, runs: [] }, undefined)).toBeUndefined()
  })
})

describe('trendRuns / previousRun', () => {
  it('lists main runs oldest first, without PR runs', () => {
    expect(trendRuns(INDEX).map((r) => r.id)).toEqual(['27-1', '28-1', '30-1'])
    expect(trendRuns(INDEX, 'main', 2).map((r) => r.id)).toEqual(['28-1', '30-1'])
  })

  it('finds the previous run of the same branch', () => {
    expect(previousRun(INDEX, RUNS.latestMain)).toBe(RUNS.olderMain)
    expect(previousRun(INDEX, RUNS.oldestMain)).toBeUndefined()
    expect(previousRun(INDEX, RUNS.pr)).toBeUndefined()
    expect(previousRun({ ...INDEX, runs: [] }, RUNS.pr)).toBeUndefined()
  })
})
