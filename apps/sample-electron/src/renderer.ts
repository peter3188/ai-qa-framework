// Renderer: renders the cart line. The rules live in quantity.ts (unit tested), this file only
// wires the DOM and is covered by the Playwright E2E tests (e2e/).
import { CartLine } from './quantity.ts'

const line = new CartLine()

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error(`missing #${id}`)
  return found as T
}

const quantity = element<HTMLOutputElement>('quantity')
const input = element<HTMLInputElement>('quantity-input')
const error = element<HTMLParagraphElement>('error')

function render(): void {
  quantity.textContent = `수량: ${line.quantity}`
  error.textContent = line.error ?? ''
  error.hidden = line.error === null
}

element<HTMLFormElement>('cart').addEventListener('submit', (event) => {
  event.preventDefault()
  line.change(input.value)
  render()
})

render()
