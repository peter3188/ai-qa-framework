// Fault injection for the black-box evaluation (docs/blackbox-qa.md §10.2, evals/blackbox/faults.yaml).
// Off by default: with no fault active the shop behaves as its requirements say.

const FAULT_ID = /^F\d{2,}$/

/** `F01,F07` → ['F01', 'F07']; unknown tokens are ignored, so a typo never breaks the shop. */
export function parseFaults(list: string | undefined): string[] {
  return (list ?? '')
    .split(',')
    .map((id) => id.trim().toUpperCase())
    .filter((id) => FAULT_ID.test(id))
}

/** mulberry32: a tiny seeded generator, so intermittent faults repeat for the same seed. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

export class Faults {
  private active = new Set<string>()
  private random = seeded(1)
  seed = 1

  constructor(ids: readonly string[] = [], seed = 1) {
    this.set(ids, seed)
  }

  set(ids: readonly string[], seed = 1): void {
    this.active = new Set(ids)
    this.seed = seed
    this.random = seeded(seed)
  }

  list(): string[] {
    return [...this.active].sort()
  }

  on(id: string): boolean {
    return this.active.has(id)
  }

  /** An intermittent fault: active and the seeded draw is below `probability`. */
  sometimes(id: string, probability: number): boolean {
    return this.on(id) && this.random() < probability
  }
}

/** The shop's faults, from `SHOP_FAULTS` at start-up and the test API afterwards. */
export const faults = new Faults(
  parseFaults(process.env.SHOP_FAULTS),
  Number(process.env.SHOP_FAULT_SEED ?? 1),
)

export const fault = (id: string): boolean => faults.on(id)
