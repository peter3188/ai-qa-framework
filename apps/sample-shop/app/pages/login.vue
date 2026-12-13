<script setup lang="ts">
// REQ-006 AC1–AC2.
const route = useRoute()
const { refresh } = useSession()
const id = ref('')
const password = ref('')
const failed = ref('')

/** Only same-site paths are followed after login. */
const redirectTo = () => {
  const target = route.query.redirect
  return typeof target === 'string' && target.startsWith('/') && !target.startsWith('//')
    ? target
    : '/'
}

async function login(body: Record<string, unknown>) {
  try {
    await $fetch('/api/auth/login', { method: 'POST', body })
    failed.value = ''
    await refresh()
    await navigateTo(redirectTo())
  } catch (e) {
    failed.value = messageOf(e, '로그인하지 못했습니다')
  }
}
</script>

<template>
  <section>
    <h1>로그인</h1>
    <form novalidate @submit.prevent="login({ id, password })">
      <label>
        아이디
        <input v-model="id" type="text" name="id" autocomplete="username" />
      </label>
      <label>
        비밀번호
        <input v-model="password" type="password" name="password" autocomplete="current-password" />
      </label>
      <button type="submit">로그인</button>
    </form>
    <button type="button" @click="login({ demo: true })">데모 계정으로 로그인</button>
    <p v-if="failed" role="alert">{{ failed }}</p>
  </section>
</template>
