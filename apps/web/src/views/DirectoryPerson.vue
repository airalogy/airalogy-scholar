<template>
  <main class="scholar-workspace">
    <div class="ws-container">
      <router-link class="ws-tool" to="/scholars">← {{ t('roster.back') }}</router-link>
      <p v-if="loading" role="status">{{ t('common.loading') }}</p>
      <p v-if="failed" role="alert">{{ t('roster.noPermission') }}</p>
      <template v-if="data"
        ><header class="ws-header">
          <div>
            <p>{{ t('roster.profile') }}</p>
            <h1>{{ data.name }}</h1>
            <span v-for="badge in data.labels" :key="badge.key" class="ws-badge">{{
              locale.startsWith('zh') ? badge.zh : badge.en
            }}</span>
          </div>
        </header>
        <section class="ws-card">
          <h2>{{ t('roster.works') }} · {{ data.total }}</h2>
          <ul>
            <li v-for="p in data.papers" :key="p.id">
              <router-link :to="'/papers/' + p.id">{{ p.title }}</router-link>
            </li>
          </ul>
          <p v-if="!data.total">{{ t('roster.noWorks') }}</p>
          <nav v-if="data.total > 25">
            <button :disabled="page <= 1" @click="page--">{{ t('roster.previous') }}</button>
            <button :disabled="page * 25 >= data.total" @click="page++">
              {{ t('roster.next') }}
            </button>
          </nav>
        </section></template
      >
    </div>
  </main>
</template>
<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { apiClient } from '@/api/client'
import { useAuth } from '@/composables/useAuth'
import type { DirectoryBadge } from '@/api/scholars'
import '@/theme/workspace.css'
interface Profile {
  name: string
  labels: DirectoryBadge[]
  total: number
  papers: Array<{ id: string; title: string }>
}
const { t, locale } = useI18n(),
  route = useRoute(),
  page = ref(1),
  data = ref<Profile | null>(null),
  failed = ref(false),
  loading = ref(false)
watch(
  () => route.params.id,
  () => {
    page.value = 1
  },
)
watch(
  [() => route.params.id, page, useAuth().isLoggedIn],
  async ([id, n], _, cleanup) => {
    const ctl = new AbortController()
    cleanup(() => ctl.abort())
    data.value = null
    failed.value = false
    loading.value = true
    try {
      const res = await apiClient.get<{ data: Profile }>(
        '/v1/scholars/directory/people/' + encodeURIComponent(String(id)),
        { params: { page: n }, signal: ctl.signal },
      )
      if (!ctl.signal.aborted) data.value = res.data.data
    } catch {
      if (!ctl.signal.aborted) failed.value = true
    } finally {
      if (!ctl.signal.aborted) loading.value = false
    }
  },
  { immediate: true },
)
</script>
<style scoped>
li {
  margin: 0.7rem 0;
}
a {
  color: var(--scholar-primary);
}
.ws-badge {
  margin-inline-end: 0.4rem;
}
</style>
