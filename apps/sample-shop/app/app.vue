<script setup lang="ts">
interface SiteLink {
  label: string
  href: string
}

const { session, refresh } = useSession()
const route = useRoute()
const { data: site } = await useFetch<{ links: SiteLink[] }>('/api/site')
const hydrated = ref(false)

onMounted(async () => {
  hydrated.value = true
  await refresh()
})
watch(
  () => route.fullPath,
  () => refresh(),
)

async function logout() {
  await $fetch('/api/auth/logout', { method: 'POST' })
  await refresh()
  await navigateTo('/')
}
</script>

<template>
  <div class="shop">
    <header>
      <nav aria-label="주 메뉴">
        <NuxtLink to="/">상품</NuxtLink>
        <NuxtLink to="/cart" data-testid="nav-cart">장바구니 ({{ session.cartCount }})</NuxtLink>
        <NuxtLink to="/orders">주문 내역</NuxtLink>
        <template v-if="session.user">
          <span data-testid="user-name">{{ session.user.name }}님</span>
          <button type="button" @click="logout">로그아웃</button>
        </template>
        <NuxtLink v-else to="/login">로그인</NuxtLink>
      </nav>
    </header>
    <main :data-hydrated="hydrated">
      <NuxtPage />
    </main>
    <footer>
      <a v-for="link in site?.links ?? []" :key="link.href" :href="link.href">{{ link.label }}</a>
    </footer>
  </div>
</template>

<style>
.shop {
  font-family: system-ui, sans-serif;
  max-width: 48rem;
  margin: 0 auto;
  padding: 1rem;
}
.shop nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin-block: 0.5rem;
}
.shop [role='alert'] {
  color: #b00020;
}
.shop footer {
  display: flex;
  gap: 1rem;
  margin-top: 2rem;
}
</style>
