<template>
  <main class="scholar-workspace output-ui">
    <div class="ws-container">
      <nav class="ws-crumbs" :aria-label="t('workspace.breadcrumb')">
        <router-link to="/papers">← {{ t('outputs.official') }}</router-link>
      </nav>
      <header class="ws-header">
        <div>
          <h1>{{ t('outputs.siteCatalogue') }}</h1>
          <p>{{ t('outputs.siteHint') }}</p>
        </div>
      </header>
      <section
        class="ws-card catalogue-list"
        :aria-busy="busy"
        :aria-label="t('outputs.siteCatalogue')"
      >
        <p v-if="busy" role="status">{{ t('common.loading') }}</p>
        <p v-else-if="error" role="alert">
          {{ error }} <button @click="load(offset)">{{ t('adminHome.retry') }}</button>
        </p>
        <p v-else-if="!items.length" class="claim-empty">
          <icon-book aria-hidden="true" />{{ t('outputs.emptyCatalogue') }}
        </p>
        <article v-for="x in items" :key="x.id" class="claim-record">
          <header class="record-heading">
            <h2>{{ x.title }}</h2>
            <span class="claim-status" :data-status="x.status">{{ t('outputs.' + x.status) }}</span>
          </header>
          <p v-if="x.doi" class="record-doi">DOI · {{ x.doi }}</p>
        </article>
        <nav v-if="offset || next !== null" class="ws-actions">
          <button v-if="offset" :disabled="busy" @click="load(Math.max(0, offset - 25))">
            {{ t('roster.previous') }}</button
          ><button v-if="next !== null" :disabled="busy" @click="load(next)">
            {{ t('roster.next') }}
          </button>
        </nav>
      </section>
    </div>
  </main>
</template>
<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { useSiteInstitution } from '@/composables/useSiteInstitution'
import { useI18n } from 'vue-i18n'
import { outputsGet } from '@/api/outputClaims'
import { IconBook } from '@arco-design/web-vue/es/icon'
import '@/theme/workspace.css'
import '@/theme/output-claims.css'
interface Row {
  id: string
  title: string
  doi: string | null
  status: string
}
const { slug } = useSiteInstitution()
const { t } = useI18n(),
  items = ref<Row[]>([]),
  next = ref<number | null>(null),
  offset = ref(0),
  busy = ref(false),
  error = ref('')
let ctrl: AbortController | undefined
const load = async (n: number): Promise<void> => {
  ctrl?.abort()
  const active = new AbortController()
  ctrl = active
  busy.value = true
  error.value = ''
  items.value = []
  next.value = null
  try {
    if (!slug.value) {
      error.value = t('papersPage.listLoadFailed')
      return
    }
    const d = await outputsGet<{ items: Row[]; next: number | null }>(
      slug.value,
      '/catalogue',
      { offset: n },
      active.signal,
    )
    if (ctrl === active) {
      items.value = d.items
      next.value = d.next
      offset.value = n
    }
  } catch (e) {
    if (!active.signal.aborted) error.value = String(e)
  } finally {
    if (ctrl === active) busy.value = false
  }
}
watch(
  slug,
  () => load(0),
  { immediate: true },
)
onUnmounted(() => ctrl?.abort())
</script>
