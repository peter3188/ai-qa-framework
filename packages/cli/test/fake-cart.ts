import type {
  ActionOutcome,
  BrowserAction,
  BrowserDriver,
  Observation,
  ProcessRunner,
} from '@aqf/core'

/*
 * A fake shop behind the BrowserDriver interface and its requirement, shared by the design-mode
 * (track B3) and promote (track B5) tests.
 */

export const BASE = 'http://127.0.0.1:3300'

export interface Behaviour {
  /** Largest quantity the cart accepts (the requirement says 99). */
  max: number
  /** Changes reach the server (false: lost on reload). */
  persist: boolean
  /** Accept 100 only on every other execution (an intermittent defect). */
  flaky?: boolean
}

/**
 * A one-product cart behind the BrowserDriver interface: `/` has "Add", `/cart` has the quantity
 * field, "Change", the quantity text and an alert. The server state survives a reload; the
 * runner's reset command clears it.
 */
export function cart(behaviour: Behaviour) {
  const server = { quantity: 0, opens: 0 }
  const calls: string[] = []
  let path = '/'
  let draft = ''
  let shown = 0
  let error = ''
  const driver: BrowserDriver = {
    name: 'fake-cart',
    open: async () => {
      server.opens++
      calls.push('open')
      path = '/'
      error = ''
    },
    observe: async (): Promise<Observation> => {
      const lines =
        path === '/cart'
          ? [
              `- textbox "Qty": "${draft}"`,
              '- button "Change"',
              `- text: ${shown}개`,
              ...(error ? [`- alert: ${error}`] : []),
            ]
          : ['- button "Add"']
      const elements =
        path === '/cart'
          ? [
              { ref: 'e1', role: 'textbox', name: 'Qty', disabled: false, value: draft },
              { ref: 'e2', role: 'button', name: 'Change', disabled: false },
            ]
          : [{ ref: 'e1', role: 'button', name: 'Add', disabled: false }]
      return {
        url: `${BASE}${path}`,
        title: path,
        snapshot: lines.join('\n'),
        elements,
        events: [],
      }
    },
    act: async (action: BrowserAction): Promise<ActionOutcome> => {
      calls.push(action.kind)
      if (action.kind === 'navigate') {
        path = action.path
        shown = server.quantity
        draft = String(server.quantity)
        error = ''
      } else if (action.kind === 'reload') {
        shown = server.quantity
        draft = String(server.quantity)
        error = ''
      } else if (action.kind === 'fill') {
        draft = typeof action.value === 'string' ? action.value : ''
      } else if (action.kind === 'click' && path === '/') {
        server.quantity++
      } else if (action.kind === 'click' && path === '/cart') {
        const n = draft.trim() === '' ? Number.NaN : Number(draft)
        const max = behaviour.flaky ? (server.opens % 2 === 0 ? 100 : 99) : behaviour.max
        if (!Number.isInteger(n)) error = '수량은 정수여야 합니다'
        else if (n < 1) error = '수량은 1 이상이어야 합니다'
        else if (n > max) error = '수량은 99 이하여야 합니다'
        else {
          error = ''
          shown = n
          if (behaviour.persist) server.quantity = n
        }
      }
      return { ok: true, durationMs: 1 }
    },
    locatorOf: () => undefined,
    startTrace: async () => {},
    stopTrace: async () => null,
    close: async () => {
      calls.push('close')
    },
  }
  const runner: ProcessRunner = {
    run: async () => {
      server.quantity = 0
      return 0
    },
    capture: async () => ({ code: 0, output: '' }),
  }
  return { driver, runner, calls }
}

export const REQ = `---
id: REQ-900
title: 수량
priority: high
---

## 수용 기준

- AC1: 수량은 1 이상 99 이하의 정수만 허용하고, 아니면 메시지를 표시하고 수량을 바꾸지 않는다.

## 블랙박스 검증

\`\`\`qa-checks
version: 1
checks:
  - ac: AC1
    technique: boundary-value
    title: 수량
    setup:
      - navigate: /
      - click: { role: button, name: Add }
      - navigate: /cart
    field: { role: textbox, name: Qty }
    domain: { kind: integer, min: 1, max: 99 }
    submit:
      - click: { role: button, name: Change }
    expect:
      valid:
        - textVisible: '/(?:^|\\D){value}개/'
      below:
        - textVisible: 수량은 1 이상이어야 합니다
        - noChange: { pattern: '/(\\d+)개/' }
      above:
        - textVisible: 수량은 99 이하여야 합니다
        - noChange: { pattern: '/(\\d+)개/' }
      invalid:
        - textVisible: 수량은 정수여야 합니다
    consistency:
      valid:
        afterReload:
          - textVisible: '/(?:^|\\D){value}개/'
  - ac: AC1
    technique: equivalence-partitioning
    title: 없는 화면
    act:
      - click: { role: button, name: Missing }
\`\`\`
`

