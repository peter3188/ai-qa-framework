// REQ-009 AC1 (checkout form), REQ-010 AC2–AC3 (order states).

export const ORDER_STATUS = {
  paid: '결제완료',
  shipping: '배송중',
  cancelled: '취소됨',
} as const

export type OrderStatus = keyof typeof ORDER_STATUS

/** REQ-010 AC2–AC3: only a paid order can be cancelled. */
export function canCancel(status: OrderStatus): boolean {
  return status === 'paid'
}

export const PAYMENT_METHODS = {
  card: '신용카드',
  transfer: '계좌이체',
} as const

export type PaymentMethod = keyof typeof PAYMENT_METHODS

export interface CheckoutForm {
  recipient: string
  address: string
  payment: string
}

export type CheckoutErrors = Partial<Record<keyof CheckoutForm, string>>

export const RECIPIENT_MAX = 20

/** REQ-009 AC1: recipient 1–20 characters, address required, payment method required. */
export function validateCheckout(form: CheckoutForm): CheckoutErrors {
  const errors: CheckoutErrors = {}
  const recipient = form.recipient.trim()
  if (recipient === '') errors.recipient = '받는 사람을 입력해 주세요'
  else if ([...recipient].length > RECIPIENT_MAX)
    errors.recipient = `받는 사람은 ${RECIPIENT_MAX}자 이하로 입력해 주세요`
  if (form.address.trim() === '') errors.address = '주소를 입력해 주세요'
  if (!Object.hasOwn(PAYMENT_METHODS, form.payment)) errors.payment = '결제 수단을 선택해 주세요'
  return errors
}
