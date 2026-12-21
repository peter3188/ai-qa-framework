import type { DesignRow } from '@aqf/core'
import * as ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { regressionSpecFile, renderRegressionSpec } from '../src/regression.ts'

const META = { incidentId: 'INC-2026-007', findingId: 'F-run1-3', runId: 'run1' }

const ROW: DesignRow = {
  id: 'REQ-008:AC2#b8',
  requirement: 'REQ-008',
  ac: 'AC2',
  technique: 'boundary-value',
  title: '장바구니 수량 — max+1',
  input: '"100"',
  setup: [
    { navigate: '/products/1' },
    { click: { role: 'button', name: '장바구니 담기', nth: 0 } },
    { navigate: '/cart' },
  ],
  act: [
    { fill: { target: { role: 'textbox', name: '사과 수량', nth: 0 }, value: '{value}' } },
    { click: { role: 'button', name: '변경', nth: 0 } },
  ],
  expect: [{ textVisible: '수량은 99 이하여야 합니다' }, { noChange: { pattern: '/(\\d+)개/' } }],
  vars: { value: '100' },
}

/** Syntax errors of the generated TypeScript (no type check: @playwright/test is not loaded). */
function syntaxErrors(code: string): string[] {
  const out = ts.transpileModule(code, {
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  })
  return (out.diagnostics ?? []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
}

describe('renderRegressionSpec (track B5)', () => {
  it('replays the row with role + name locators and asserts the requirement’s expectations', () => {
    const spec = renderRegressionSpec(ROW, META)
    expect(syntaxErrors(spec)).toEqual([])
    expect(spec).toContain(
      'test("[REQ-008:AC2] 장바구니 수량 — max+1 (\\"100\\")", { tag: ["@INC-2026-007", "@REQ-008:AC2"] }, async ({ page }) => {',
    )
    const body = spec.slice(spec.indexOf('async ({ page }) => {'))
    const lines = body
      .split('\n')
      .slice(1, -2)
      .map((l) => l.trim())
    expect(lines).toEqual([
      'const settle = quietNetwork(page)',
      'await page.goto("/products/1")',
      'await settle()',
      'await page.getByRole("button", { name: "장바구니 담기", exact: true }).nth(0).click()',
      'await settle()',
      'await page.goto("/cart")',
      'await settle()',
      // noChange reads its value before the steps under test.
      'const before1 = firstMatch(await snapshot(page), new RegExp("(\\\\d+)개", ""))',
      'await page.getByRole("textbox", { name: "사과 수량", exact: true }).nth(0).fill("100")',
      'await settle()',
      'await page.getByRole("button", { name: "변경", exact: true }).nth(0).click()',
      'await settle()',
      'await expect.poll(() => snapshot(page)).toContain("수량은 99 이하여야 합니다")',
      'expect(firstMatch(await snapshot(page), new RegExp("(\\\\d+)개", ""))).toBe(before1)',
    ])
    expect(spec).toContain('Regression test for INC-2026-007')
    expect(spec).toContain('must not be deleted or skipped')
    expect(regressionSpecFile('INC-2026-007')).toBe('INC-2026-007.spec.ts')
  })

  it('waits for a text the way the explorer does (a timed game round)', () => {
    const spec = renderRegressionSpec(
      {
        ...ROW,
        act: [
          { waitFor: { text: '게임 끝', timeoutMs: 75_000 } },
          { waitFor: { text: '/\\d+점/', timeoutMs: 1_000 } },
        ],
      },
      META,
    )
    expect(syntaxErrors(spec)).toEqual([])
    expect(spec).toContain(
      'await expect.poll(() => snapshot(page), { timeout: 75000 }).toContain("게임 끝")',
    )
    expect(spec).toContain(
      'await expect.poll(() => snapshot(page), { timeout: 1000 }).toMatch(new RegExp("\\\\d+점", ""))',
    )
  })

  it('covers every expectation kind with valid code', () => {
    const link = { role: 'link', url: '/orders/\\d', nth: 0 }
    const spec = renderRegressionSpec(
      {
        ...ROW,
        setup: [{ navigate: '/orders' }],
        act: [
          { clickTwice: { role: 'button', name: '/^결제/', nth: 0 } },
          { click: link },
          { press: 'Enter' },
          { back: true },
        ],
        expect: [
          { textHidden: '/오류/' },
          { valueEquals: { target: { role: 'textbox', name: '수량', nth: 0 }, value: '{value}' } },
          { urlMatches: '/orders/\\d+$' },
          { elementState: { target: link, state: 'present' } },
          { elementState: { target: { role: 'button', name: '취소', nth: 0 }, state: 'absent' } },
          { elementState: { target: { role: 'button', name: '취소', nth: 0 }, state: 'disabled' } },
          { countEquals: { target: link, count: 2 } },
          { countEquals: { target: { role: 'link', nth: 0 }, min: 1 } },
          { countEquals: { line: '- listitem', count: 3 } },
          { noChange: { target: { role: 'textbox', name: '수량', nth: 0 } } },
          { labeledValue: { label: '상품 합계', value: '8,500원' } },
          { ordered: { pattern: '주문 #(\\d+)', order: 'desc' } },
        ],
        consistency: { afterReload: [{ textVisible: '{value}개' }] },
      },
      META,
    )
    expect(syntaxErrors(spec)).toEqual([])
    for (const fragment of [
      'getByRole("button", { name: new RegExp("^결제", "") }).nth(0).click({ clickCount: 2 })',
      'await pick(await withUrl(page.getByRole("link"), new RegExp("\\\\/orders\\\\/\\\\d", "")), 0).click()',
      'await page.keyboard.press("Enter")',
      'await page.goBack()',
      '.not.toMatch(new RegExp("오류", ""))',
      'toHaveValue("100")',
      'toHaveURL(new RegExp("/orders/\\\\d+$"))',
      '(await withUrl(page.getByRole("link"), new RegExp("\\\\/orders\\\\/\\\\d", ""))).length).toBeGreaterThan(0)',
      '.count()).toBeLessThanOrEqual(0)',
      '.toBeDisabled()',
      '.length).toBe(2)',
      'page.getByRole("link").count()).toBeGreaterThanOrEqual(1)',
      'new RegExp("- listitem").test(l)).length).toBe(3)',
      'const before9 = await page.getByRole("textbox", { name: "수량", exact: true }).nth(0).inputValue()',
      'labeledValue(await snapshot(page), "상품 합계")).toBe("8,500원")',
      'isOrdered(await snapshot(page), new RegExp("주문 #(\\\\d+)", \'g\'), "desc")).toBe(true)',
      '// Consistency: the same expectations after a reload',
      'await page.reload()',
      '.toContain("100개")',
    ]) {
      expect(spec, fragment).toContain(fragment)
    }
  })
})
