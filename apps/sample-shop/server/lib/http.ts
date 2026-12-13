// Small helpers shared by the API handlers.
import type { H3Event } from 'h3'
import { store, type User } from './store'

/** Session id set by server/middleware/session.ts. */
export function sidOf(event: H3Event): string {
  return event.context.sid as string
}

/** REQ-006 AC4: API calls that need a login answer 401. */
export function requireUser(event: H3Event): User {
  const user = store.user(sidOf(event))
  if (!user) throw createError({ statusCode: 401, message: '로그인이 필요합니다' })
  return user
}

/** A positive integer route parameter, or a 404 with `message`. */
export function idParam(event: H3Event, message: string): number {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw createError({ statusCode: 404, message })
  return id
}
