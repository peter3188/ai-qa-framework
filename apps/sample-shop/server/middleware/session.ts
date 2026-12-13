// Anonymous session cookie for every request: carts belong to the browser, orders to the user.
import { randomUUID } from 'node:crypto'

const SID = /^[\w-]{8,64}$/

export default defineEventHandler((event) => {
  let sid = getCookie(event, 'sid')
  if (!sid || !SID.test(sid)) {
    sid = randomUUID()
    setCookie(event, 'sid', sid, { httpOnly: true, sameSite: 'lax', path: '/' })
  }
  event.context.sid = sid
})
