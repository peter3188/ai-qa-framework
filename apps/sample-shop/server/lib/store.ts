// In-memory data of the sample shop. `reset()` restores the seed data (test API, evaluation runs).
import type { Product } from '../../shared/catalog'
import { findCoupon, priceOrder, type Coupon, type PriceBreakdown } from '../../shared/money'
import {
  canCancel,
  validateCheckout,
  type CheckoutErrors,
  type CheckoutForm,
  type OrderStatus,
  type PaymentMethod,
} from '../../shared/orders'
import { MAX_QUANTITY } from '../../shared/quantity'

export interface User {
  id: string
  password: string
  name: string
}

export interface CartLine {
  productId: number
  name: string
  price: number
  quantity: number
}

export interface Order {
  id: number
  userId: string
  createdAt: string
  status: OrderStatus
  recipient: string
  address: string
  payment: PaymentMethod
  lines: CartLine[]
  coupons: string[]
  price: PriceBreakdown
}

export interface Session {
  userId?: string
  cart: Map<number, number>
  /** Applied coupon codes: one at most (REQ-009 AC3). */
  coupons: string[]
  /** Idempotency keys of checkouts already placed → order id (REQ-009 AC4). */
  placed: Map<string, number>
}

const PRODUCTS: readonly Product[] = [
  { id: 1, name: '사과', category: 'fruit', price: 3000, stock: 50, tags: ['국내산', '제철'] },
  { id: 2, name: '바나나', category: 'fruit', price: 2500, stock: 40, tags: ['수입'] },
  { id: 3, name: 'Apple Pie', category: 'bakery', price: 12000, stock: 10, tags: ['오늘 구움'] },
  { id: 4, name: '크루아상', category: 'bakery', price: 3500, stock: 30, tags: ['버터'] },
  { id: 5, name: '우유', category: 'drink', price: 2800, stock: 60, tags: ['냉장'] },
  { id: 6, name: '오렌지 주스', category: 'drink', price: 4500, stock: 25, tags: ['착즙'] },
  { id: 7, name: 'Green Tea', category: 'drink', price: 3500, stock: 35, tags: ['무가당'] },
  { id: 8, name: '바게트', category: 'bakery', price: 4000, stock: 20, tags: ['오늘 구움'] },
]

const USERS: readonly User[] = [
  { id: 'demo', password: 'demo1234', name: '데모 사용자' },
  { id: 'other', password: 'other1234', name: '다른 사용자' },
]

export const DEMO_USER = 'demo'

const seedLine = (productId: number, quantity: number): CartLine => {
  const p = PRODUCTS.find((x) => x.id === productId) as Product
  return { productId, name: p.name, price: p.price, quantity }
}

function seedOrders(): Order[] {
  const order = (
    id: number,
    userId: string,
    status: OrderStatus,
    createdAt: string,
    lines: CartLine[],
  ): Order => ({
    id,
    userId,
    createdAt,
    status,
    recipient: userId === DEMO_USER ? '홍길동' : '김철수',
    address: '서울시 중구 세종대로 110',
    payment: 'card',
    lines,
    coupons: [],
    price: priceOrder(lines),
  })
  return [
    order(1, 'other', 'paid', '2026-12-01T10:00:00.000Z', [seedLine(3, 1)]),
    order(2, DEMO_USER, 'shipping', '2026-12-02T09:30:00.000Z', [seedLine(1, 2), seedLine(5, 1)]),
    order(3, DEMO_USER, 'paid', '2026-12-03T15:00:00.000Z', [seedLine(6, 3)]),
  ]
}

export type CheckoutResult =
  { ok: true; order: Order } | { ok: false; errors: CheckoutErrors } | { ok: false; empty: true }

export type CancelResult =
  { ok: true; order: Order } | { ok: false; reason: 'not-found' | 'not-cancellable' }

export class ShopStore {
  products: Product[] = []
  users: User[] = []
  orders: Order[] = []
  sessions = new Map<string, Session>()
  private nextOrderId = 1
  /** Clock for order timestamps, replaceable in tests. */
  now: () => Date = () => new Date()

  constructor() {
    this.reset()
  }

  reset(): void {
    this.products = PRODUCTS.map((p) => ({ ...p, tags: [...p.tags] }))
    this.users = USERS.map((u) => ({ ...u }))
    this.orders = seedOrders()
    this.nextOrderId = this.orders.length + 1
    this.sessions.clear()
  }

  session(sid: string): Session {
    let session = this.sessions.get(sid)
    if (!session) {
      session = { cart: new Map(), coupons: [], placed: new Map() }
      this.sessions.set(sid, session)
    }
    return session
  }

  product(id: number): Product | undefined {
    return this.products.find((p) => p.id === id)
  }

  user(sid: string): User | undefined {
    const id = this.session(sid).userId
    return id === undefined ? undefined : this.users.find((u) => u.id === id)
  }

  /** REQ-006 AC1–AC2. */
  login(sid: string, id: string, password: string): User | undefined {
    const user = this.users.find((u) => u.id === id.trim() && u.password === password)
    if (user) this.session(sid).userId = user.id
    return user
  }

  logout(sid: string): void {
    delete this.session(sid).userId
  }

  cart(sid: string): CartLine[] {
    return [...this.session(sid).cart].map(([productId, quantity]) =>
      cartLine(this, productId, quantity),
    )
  }

  /** REQ-008 AC1: one more of the product, at most MAX_QUANTITY. */
  addToCart(sid: string, productId: number): CartLine | undefined {
    if (!this.product(productId)) return undefined
    const cart = this.session(sid).cart
    const quantity = Math.min((cart.get(productId) ?? 0) + 1, MAX_QUANTITY)
    cart.set(productId, quantity)
    return cartLine(this, productId, quantity)
  }

  /** The quantity must already be validated (REQ-008 AC2). */
  setQuantity(sid: string, productId: number, quantity: number): CartLine | undefined {
    const cart = this.session(sid).cart
    if (!cart.has(productId)) return undefined
    cart.set(productId, quantity)
    return cartLine(this, productId, quantity)
  }

  removeFromCart(sid: string, productId: number): boolean {
    return this.session(sid).cart.delete(productId)
  }

  coupons(sid: string): Coupon[] {
    return this.session(sid).coupons.flatMap((code) => findCoupon(code) ?? [])
  }

  price(sid: string): PriceBreakdown {
    return priceOrder(this.cart(sid), this.coupons(sid))
  }

  /** REQ-009 AC4: places the order once per idempotency key, empties the cart. */
  checkout(sid: string, form: CheckoutForm, key: string, dedupe = true): CheckoutResult {
    const session = this.session(sid)
    const userId = session.userId as string
    const previous = this.orders.find((o) => o.id === session.placed.get(key))
    if (dedupe && previous) return { ok: true, order: previous }
    const errors = validateCheckout(form)
    if (Object.keys(errors).length > 0) return { ok: false, errors }
    let lines = this.cart(sid)
    let price = this.price(sid)
    let coupons = [...session.coupons]
    // Fault F16 (no key check): the second request of a double click read the cart before the
    // first one emptied it, so it orders the same lines again.
    if (lines.length === 0 && !dedupe && previous) {
      lines = previous.lines
      price = previous.price
      coupons = [...previous.coupons]
    }
    if (lines.length === 0) return { ok: false, empty: true }
    const order: Order = {
      id: this.nextOrderId++,
      userId,
      createdAt: this.now().toISOString(),
      status: 'paid',
      recipient: form.recipient.trim(),
      address: form.address.trim(),
      payment: form.payment as PaymentMethod,
      lines,
      coupons,
      price,
    }
    this.orders.push(order)
    session.placed.set(key, order.id)
    session.cart.clear()
    session.coupons = []
    return { ok: true, order }
  }

  /** REQ-010 AC1: the user's orders, newest first. */
  ordersOf(userId: string): Order[] {
    return this.orders
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
  }

  /** REQ-010 AC4: another user's order does not exist for this user. */
  order(userId: string, id: number, checkOwner = true): Order | undefined {
    return this.orders.find((o) => o.id === id && (!checkOwner || o.userId === userId))
  }

  /** REQ-010 AC2–AC3. */
  cancel(userId: string, id: number, checkStatus = true): CancelResult {
    const order = this.order(userId, id)
    if (!order) return { ok: false, reason: 'not-found' }
    if (checkStatus && !canCancel(order.status)) return { ok: false, reason: 'not-cancellable' }
    order.status = 'cancelled'
    return { ok: true, order }
  }
}

function cartLine(store: ShopStore, productId: number, quantity: number): CartLine {
  const p = store.product(productId) as Product
  return { productId, name: p.name, price: p.price, quantity }
}

/** The shop's single store (one Nitro process). */
export const store = new ShopStore()
