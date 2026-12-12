import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it } from 'vitest'
import CartItemRow from '../../app/components/CartItemRow.vue'

const item = { id: 'apple', name: '사과', unitPrice: 1000, quantity: 2 }

describe('CartItemRow', () => {
  it('[REQ-002:AC1] [REQ-002:AC3] shows the name and line total', async () => {
    const wrapper = await mountSuspended(CartItemRow, { props: { item } })

    expect(wrapper.text()).toContain('사과')
    expect(wrapper.get('[data-testid="line-total-apple"]').text()).toBe('2,000원')
  })

  it('[REQ-003:AC1] limits the input to the allowed range', async () => {
    const wrapper = await mountSuspended(CartItemRow, { props: { item } })
    const input = wrapper.get('[data-testid="qty-apple"]')

    expect(input.attributes('min')).toBe('1')
    expect(input.attributes('max')).toBe('99')
    expect(input.attributes('step')).toBe('1')
  })

  it('[REQ-003:AC3] labels the input with the item name', async () => {
    const wrapper = await mountSuspended(CartItemRow, { props: { item } })

    expect(wrapper.get('[data-testid="qty-apple"]').attributes('aria-label')).toBe('사과 수량')
  })

  it('[REQ-003:AC2] emits the entered quantity as a number on change', async () => {
    const wrapper = await mountSuspended(CartItemRow, { props: { item } })
    const input = wrapper.get('[data-testid="qty-apple"]')

    // setValue() dispatches both `input` and `change`, like a user committing the value.
    await input.setValue('5')

    expect(wrapper.emitted('update:quantity')).toEqual([[5]])
  })
})
