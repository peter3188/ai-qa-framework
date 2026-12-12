import {
  cartTotal,
  QUANTITY_ERROR_MESSAGES,
  validateQuantity,
  type CartItem,
} from '~/utils/cart'

const SEED_ITEMS: CartItem[] = [
  { id: 'apple', name: '사과', unitPrice: 1000, quantity: 2 },
  { id: 'pear', name: '배', unitPrice: 3000, quantity: 1 },
]

export function useCart() {
  const items = useState<CartItem[]>('cart-items', () => SEED_ITEMS.map((item) => ({ ...item })))
  const error = useState<string | null>('cart-error', () => null)
  const total = computed(() => cartTotal(items.value))

  /** Returns true when the quantity was accepted (REQ-001). */
  function setQuantity(id: string, input: number): boolean {
    const result = validateQuantity(input)
    if (!result.ok) {
      error.value = QUANTITY_ERROR_MESSAGES[result.reason]
      return false
    }
    error.value = null
    items.value = items.value.map((item) =>
      item.id === id ? { ...item, quantity: result.value } : item,
    )
    return true
  }

  return { items, error, total, setQuantity }
}
