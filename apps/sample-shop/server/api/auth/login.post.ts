// REQ-006 AC1–AC2. `{ demo: true }` logs in the demo account (the "데모 계정으로 로그인" button).
import { sidOf } from '../../lib/http'
import { DEMO_USER, store } from '../../lib/store'

interface LoginBody {
  id?: unknown
  password?: unknown
  demo?: unknown
}

export default defineEventHandler(async (event) => {
  const body = ((await readBody<LoginBody>(event)) ?? {}) as LoginBody
  const sid = sidOf(event)
  const demo = store.users.find((u) => u.id === DEMO_USER)
  const user =
    body.demo === true && demo
      ? store.login(sid, demo.id, demo.password)
      : store.login(sid, String(body.id ?? ''), String(body.password ?? ''))
  if (!user)
    throw createError({ statusCode: 401, message: '아이디 또는 비밀번호가 올바르지 않습니다' })
  return { user: { id: user.id, name: user.name } }
})
