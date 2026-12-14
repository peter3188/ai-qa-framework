import { describe, expect, it } from 'vitest'
import { parseAriaSnapshot, redact } from '../src/index.ts'

const SNAPSHOT = `- banner:
  - heading "Shop" [level=1]
  - link "Home":
    - /url: /
- main:
  - textbox "Email": user@example.test
  - spinbutton "수량": "3"
  - button "Save" [disabled]
  - button "Save"
  - button
  - checkbox "Agree" [checked]
  - textbox
  - button "Say \\"hi\\""
  - text: plain text
  - button
`

describe('parseAriaSnapshot', () => {
  it('reads lines Playwright quotes as YAML (a name with #)', () => {
    const elements = parseAriaSnapshot(
      [
        '- list:',
        '  - listitem:',
        `    - 'link "주문 #4"':`,
        '      - /url: /orders/4',
        `    - 'button "It''s #1"'`,
      ].join('\n'),
    )
    expect(elements.map((e) => [e.role, e.name, e.url])).toEqual([
      ['link', '주문 #4', '/orders/4'],
      ['button', "It's #1", undefined],
    ])
  })

  it('lists interactive elements in order with refs, values and disabled state', () => {
    const elements = parseAriaSnapshot(SNAPSHOT)
    expect(elements.map((e) => [e.ref, e.role, e.name, e.disabled, e.value])).toEqual([
      ['e1', 'link', 'Home', false, undefined],
      ['e2', 'textbox', 'Email', false, 'user@example.test'],
      ['e3', 'spinbutton', '수량', false, '3'],
      ['e4', 'button', 'Save', true, undefined],
      ['e5', 'button', 'Save', false, undefined],
      ['e6', 'button', '', false, undefined],
      ['e7', 'checkbox', 'Agree', false, undefined],
      ['e8', 'textbox', '', false, undefined],
      ['e9', 'button', 'Say "hi"', false, undefined],
      ['e10', 'button', '', false, undefined],
    ])
  })

  it('locates named elements by role + name and unnamed ones by position within the role', () => {
    const locators = parseAriaSnapshot(SNAPSHOT).map((e) => e.locator)
    expect(locators).toEqual([
      { role: 'link', name: 'Home', nth: 0 },
      { role: 'textbox', name: 'Email', nth: 0 },
      { role: 'spinbutton', name: '수량', nth: 0 },
      { role: 'button', name: 'Save', nth: 0 },
      { role: 'button', name: 'Save', nth: 1 },
      { role: 'button', name: '', nth: 2 },
      { role: 'checkbox', name: 'Agree', nth: 0 },
      { role: 'textbox', name: '', nth: 1 },
      { role: 'button', name: 'Say "hi"', nth: 0 },
      { role: 'button', name: '', nth: 4 },
    ])
  })

  it('attaches the /url line to the link above it', () => {
    const elements = parseAriaSnapshot(
      '- link "Home":\n  - /url: /\n- link "Docs":\n  - /url: "https://docs.test/a b"\n- button "x"\n- /url: /orphan',
    )
    expect(elements.map((e) => [e.name, e.url])).toEqual([
      ['Home', '/'],
      ['Docs', 'https://docs.test/a b'],
      ['x', undefined],
    ])
  })

  it('ignores non-interactive roles and unknown lines', () => {
    expect(parseAriaSnapshot('- heading "A"\n- paragraph: text\nnot a line\n- img "logo"')).toEqual(
      [],
    )
    expect(parseAriaSnapshot('')).toEqual([])
  })

  it('reads [disabled=true] and keeps an empty value as no value', () => {
    const [element] = parseAriaSnapshot('- button "Go" [disabled=true]\n')
    expect(element?.disabled).toBe(true)
    const [field] = parseAriaSnapshot('- textbox "Name": ""')
    expect(field?.value).toBe('')
    const [blank] = parseAriaSnapshot('- textbox "Name":   ')
    expect(blank?.value).toBeUndefined()
  })
})

describe('redact', () => {
  it('replaces every secret occurrence, longest first', () => {
    expect(redact('pw=abc123 again abc123 and abc', ['abc', 'abc123'])).toBe(
      'pw=•••• again •••• and ••••',
    )
    expect(redact('nothing here', [])).toBe('nothing here')
    expect(redact('keep', [''])).toBe('keep')
  })
})
