// REQ-006 AC4: pages that need a login send anonymous visitors to the login page.
export default defineNuxtRouteMiddleware(async (to) => {
  const { refresh } = useSession()
  const { user } = await refresh()
  if (!user) return navigateTo({ path: '/login', query: { redirect: to.fullPath } })
})
