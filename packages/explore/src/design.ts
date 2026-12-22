import {
  describeTarget,
  substitute,
  type DesignRow,
  type FieldConstraints,
  type RequirementChecks,
  type SpecCheck,
  type SpecDomain,
  type SpecStep,
  type SpecTable,
} from '@aqf/core'

/*
 * Design mode, part 1 (docs/blackbox-qa.md §4.2–4.3, track B3): the verification hints of a
 * requirement → a test design table. Boundary values, equivalence classes and the pairs of a
 * decision table are generated deterministically; expectations come from the hints (= the AC).
 */

export type InputClass = 'valid' | 'below' | 'above' | 'invalid'

export interface DomainValue {
  value: string
  inputClass: InputClass
  /** Why this value (for the design table). */
  note: string
}

const uniq = <T>(list: readonly T[]) => [...new Set(list)]

/** Equivalence classes + boundary values of an integer range (§4.3). */
export function integerValues(min: number, max: number): DomainValue[] {
  const out: DomainValue[] = []
  for (const v of uniq([min - 1, min - 10])) {
    out.push({
      value: String(v),
      inputClass: 'below',
      note: v === min - 1 ? 'min-1' : '음수/하한 밖',
    })
  }
  const mid = Math.round((min + max) / 2)
  const valid = uniq([min, min + 1, mid, max - 1, max]).filter((v) => v >= min && v <= max)
  for (const v of valid) {
    const note =
      v === min ? 'min' : v === max ? 'max' : v === mid ? '중간값' : v < mid ? 'min+1' : 'max-1'
    out.push({ value: String(v), inputClass: 'valid', note })
  }
  for (const v of uniq([max + 1, max * 10 + 1])) {
    out.push({ value: String(v), inputClass: 'above', note: v === max + 1 ? 'max+1' : '큰 값' })
  }
  out.push(
    { value: `${min}.5`, inputClass: 'invalid', note: '소수' },
    { value: 'abc', inputClass: 'invalid', note: '문자' },
    { value: '', inputClass: 'invalid', note: '빈 값' },
  )
  return out
}

/** Equivalence classes + boundary values of a text length range. */
export function lengthValues(min: number, max: number): DomainValue[] {
  const text = (n: number) => 'a'.repeat(Math.max(0, n))
  const out: DomainValue[] = []
  if (min > 0) out.push({ value: text(min - 1), inputClass: 'below', note: `길이 ${min - 1}` })
  const mid = Math.round((min + max) / 2)
  for (const n of uniq([Math.max(min, 1), mid, max]).filter((n) => n >= min && n <= max)) {
    out.push({ value: text(n), inputClass: 'valid', note: `길이 ${n}` })
  }
  out.push({ value: text(max + 1), inputClass: 'above', note: `길이 ${max + 1}` })
  return out
}

/**
 * The domain of an `html` field from its live attributes: numeric min/max → integer range,
 * minlength/maxlength → length range. Nothing usable → no rows (reported as not verified).
 */
export function domainOfConstraints(
  c: FieldConstraints | undefined,
): SpecDomain['domain'] | undefined {
  if (!c) return undefined
  if (c.min !== undefined && c.max !== undefined && (c.step ?? 1) === 1) {
    return { kind: 'integer', min: c.min, max: c.max }
  }
  if (c.maxLength !== undefined && c.maxLength >= 0) {
    return { kind: 'length', min: c.minLength ?? (c.required ? 1 : 0), max: c.maxLength }
  }
  return undefined
}

/**
 * All pairs of factor values (pairwise, §4.3): a greedy, deterministic reduction of the full
 * table that still covers every pair of values of two different factors.
 */
export function allPairs(
  factors: Readonly<Record<string, readonly string[]>>,
): Record<string, string>[] {
  const names = Object.keys(factors)
  if (names.length === 0) return []
  let combos: Record<string, string>[] = [{}]
  for (const name of names) {
    combos = combos.flatMap((c) => (factors[name] ?? []).map((v) => ({ ...c, [name]: v })))
    if (combos.length > 4096) throw new Error('decision table too large for pairwise (> 4096 rows)')
  }
  if (names.length < 3) return combos
  const pairKey = (a: string, va: string, b: string, vb: string) => `${a}=${va}&${b}=${vb}`
  const pairsOf = (row: Record<string, string>) => {
    const keys: string[] = []
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const a = names[i] as string
        const b = names[j] as string
        keys.push(pairKey(a, row[a] ?? '', b, row[b] ?? ''))
      }
    }
    return keys
  }
  const uncovered = new Set(combos.flatMap(pairsOf))
  const chosen: Record<string, string>[] = []
  while (uncovered.size > 0) {
    let best = combos[0] as Record<string, string>
    let bestGain = -1
    for (const row of combos) {
      const gain = pairsOf(row).filter((k) => uncovered.has(k)).length
      if (gain > bestGain) {
        best = row
        bestGain = gain
      }
    }
    if (bestGain <= 0) break
    chosen.push(best)
    for (const k of pairsOf(best)) uncovered.delete(k)
  }
  return chosen
}

const matches = (when: Readonly<Record<string, string>>, row: Readonly<Record<string, string>>) =>
  Object.entries(when).every(([k, v]) => v === '*' || row[k] === v)

/** Values of a step's `{placeholders}`, to skip steps whose inputs are all empty. */
function placeholders(step: SpecStep): string[] {
  return [...JSON.stringify(step).matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string)
}

/** Steps of a row with variables applied; a step whose placeholders are all empty is dropped. */
export function bindSteps(
  steps: readonly SpecStep[],
  vars: Readonly<Record<string, string>>,
): SpecStep[] {
  return steps.filter((step) => {
    const names = placeholders(step)
    return names.length === 0 || names.some((n) => (vars[n] ?? '') !== '')
  })
}

function tableRows(requirement: string, check: SpecTable): DesignRow[] {
  return allPairs(check.factors).flatMap((vars, i) => {
    const expect = check.rules.filter((r) => matches(r.when, vars)).flatMap((r) => r.expect)
    if (expect.length === 0) return []
    const input = Object.entries(vars)
      .map(([k, v]) => `${k}=${v === '' ? '(빈 값)' : v}`)
      .join(', ')
    return [
      {
        id: `${requirement}:${check.ac}#t${i + 1}`,
        requirement,
        ac: check.ac,
        technique: check.technique,
        title: check.title,
        input,
        setup: check.setup,
        act: bindSteps(check.act, vars),
        expect,
        vars,
      },
    ]
  })
}

function domainRows(
  requirement: string,
  check: SpecDomain,
  domain: SpecDomain['domain'],
): DesignRow[] {
  const values =
    domain.kind === 'integer'
      ? integerValues(domain.min, domain.max)
      : domain.kind === 'length'
        ? lengthValues(domain.min, domain.max)
        : []
  return values.flatMap((v, i) => {
    const expect = check.expect[v.inputClass]
    if (expect.length === 0) return []
    const consistency = v.inputClass === 'valid' ? check.consistency?.valid : undefined
    return [
      {
        id: `${requirement}:${check.ac}#b${i + 1}`,
        requirement,
        ac: check.ac,
        technique: check.technique,
        title: `${check.title} — ${v.note}`,
        input:
          v.value.length > 24
            ? `${v.value.slice(0, 8)}… (${v.value.length}자)`
            : JSON.stringify(v.value),
        inputClass: v.inputClass,
        setup: check.setup,
        act: [{ fill: { target: check.field, value: '{value}' } }, ...check.submit],
        expect,
        ...(consistency ? { consistency } : {}),
        vars: { value: v.value },
      },
    ]
  })
}

/**
 * Design rows of one requirement. `html` domains need the live field: pass the constraints read
 * from the page (`constraintsOf`) per check index, or they produce no rows.
 */
export function expandChecks(
  requirement: string,
  spec: RequirementChecks,
  htmlConstraints: ReadonlyMap<number, FieldConstraints | undefined> = new Map(),
): DesignRow[] {
  return spec.checks.flatMap((check: SpecCheck, index): DesignRow[] => {
    if ('domain' in check) {
      const domain =
        check.domain.kind === 'html'
          ? domainOfConstraints(htmlConstraints.get(index))
          : check.domain
      return domain ? domainRows(requirement, check, domain) : []
    }
    if ('factors' in check) return tableRows(requirement, check)
    return [
      {
        id: `${requirement}:${check.ac}#s${index + 1}`,
        requirement,
        ac: check.ac,
        technique: check.technique,
        title: check.title,
        input: '',
        setup: check.setup,
        act: check.act,
        expect: check.expect,
        ...(check.consistency ? { consistency: check.consistency } : {}),
        ...(check.unspecified ? { unspecified: check.unspecified } : {}),
        vars: {},
      },
    ]
  })
}

/** A human-readable step: `button "변경" 클릭`, `textbox "사과 수량" 에 "100" 입력`. */
export function describeStep(step: SpecStep, vars: Readonly<Record<string, string>> = {}): string {
  if ('navigate' in step) return `${substitute(step.navigate, vars)} 로 이동`
  if ('click' in step) return `${describeTarget(step.click)} 클릭`
  if ('clickTwice' in step) return `${describeTarget(step.clickTwice)} 연속 두 번 클릭`
  if ('fill' in step) {
    return `${describeTarget(step.fill.target)} 에 ${JSON.stringify(substitute(step.fill.value, vars))} 입력`
  }
  if ('press' in step) return `${step.press} 키`
  if ('reload' in step) return '새로고침'
  if ('waitFor' in step) {
    const { text, timeoutMs } = step.waitFor
    return `${JSON.stringify(substitute(text, vars))} 이(가) 보일 때까지 최대 ${Math.round(timeoutMs / 1000)}초 대기`
  }
  return '뒤로 가기'
}

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

/** `design.md`: the test design table, written before any row runs (CLAUDE.md §5). */
export function renderDesignMarkdown(rows: readonly DesignRow[]): string {
  const lines = [
    '# 테스트 설계 (블랙박스, design 모드)',
    '',
    '기대값은 요구사항 문서의 `qa-checks`(수용 기준)에서 왔습니다. 구현을 보고 만들지 않았습니다.',
    '',
    '| 행 | 기준 | 기법 | 설명 | 입력 | 기대 |',
    '|---|---|---|---|---|---|',
  ]
  for (const row of rows) {
    const expected = [
      ...row.expect.map((e) => Object.keys(e)[0] ?? ''),
      ...(row.consistency?.afterReload ? ['새로고침 후 유지'] : []),
      ...(row.consistency?.afterBack ? ['뒤로 가기 후 복원'] : []),
      ...(row.unspecified ? ['명세 없음 → 받아들이면 기획 확인'] : []),
    ].join(', ')
    lines.push(
      `| ${row.id} | ${row.requirement}:${row.ac} | ${row.technique} | ${cell(row.title)} | ${cell(row.input)} | ${cell(expected)} |`,
    )
  }
  return `${lines.join('\n')}\n`
}
