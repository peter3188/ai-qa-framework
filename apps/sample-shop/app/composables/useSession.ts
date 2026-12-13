export interface SessionInfo {
  user: { id: string; name: string } | null
  cartCount: number
}

/** The logged-in user and the cart size shown in the header (REQ-006). */
export function useSession() {
  const session = useState<SessionInfo>('session', () => ({ user: null, cartCount: 0 }))
  async function refresh(): Promise<SessionInfo> {
    session.value = await $fetch<SessionInfo>('/api/session')
    return session.value
  }
  return { session, refresh }
}
