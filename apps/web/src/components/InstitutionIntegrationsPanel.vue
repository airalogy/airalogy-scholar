<template>
  <section class="integrations" :aria-label="t('connectors.title')">
    <header>
      <h2>{{ t('connectors.title') }}</h2>
      <button type="button" :disabled="loading" @click="refresh">
        {{ t('connectors.refresh') }}
      </button>
    </header>
    <p>{{ t('connectors.notice') }}</p>
    <p v-if="error" role="alert">{{ t('connectors.loadError') }}</p>
    <p v-else-if="loading" role="status">{{ t('common.loading') }}</p>
    <p v-else-if="!cards.length">{{ t('connectors.empty') }}</p>
    <article v-for="card in cards" :key="card.id" class="connector">
      <header>
        <h3>{{ card.name }}</h3>
        <strong>{{ t('connectors.status.' + connectorHealth(card, now)) }}</strong>
      </header>
      <p>
        {{ t('connectors.lastCheck') }}：{{ date(card.checkedAt) }} ·
        {{ t('connectors.interval', { hours: card.expectedHours })
        }}<span v-if="card.adapterVersion"> · {{ card.adapterVersion }}</span>
      </p>
      <p v-if="!card.items.length">{{ t('connectors.awaitManifest') }}</p>
      <ul v-else>
        <li v-for="item in card.items" :key="item.key">
          {{ item.name }} — {{ t('connectors.status.' + item.result) }}
        </li>
      </ul>
      <h4>{{ t('connectors.evidence') }}</h4>
      <p v-if="!card.directory && !card.theses">{{ t('connectors.unlinked') }}</p>
      <template v-if="card.directory">
        <p v-if="card.directory.latest">
          {{ t('connectors.latestBatch') }}：{{ date(card.directory.latest.at) }} ·
          {{ batchStatus(card.directory.latest.status) }}
        </p>
        <p>{{ t('connectors.directoryPreview') }}：{{ run(card.directory.preview) }}</p>
        <p>{{ t('connectors.directoryApply') }}：{{ run(card.directory.applied) }}</p>
      </template>
      <p v-if="!card.theses && card.items.some((item) => item.kind === 'theses')">
        {{ t('connectors.thesisNoEvidence') }}
      </p>
      <p v-if="card.theses">
        {{ t('connectors.theses') }}：{{
          card.theses.lastDraftAt
            ? t('connectors.drafts', {
                count: card.theses.draftsCreated,
                at: date(card.theses.lastDraftAt),
              })
            : t('connectors.notImported')
        }}
      </p>
    </article>
  </section>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  connectorHealth,
  loadConnectors,
  type Connector,
  type ConnectorRun,
} from '@/api/connectors'
const props = defineProps<{ slug: string }>()
const { t, locale } = useI18n()
const cards = ref<Connector[]>([])
const now = ref(Date.now())
const loading = ref(false)
const error = ref(false)
let request: AbortController | undefined
let timer: ReturnType<typeof setInterval> | undefined
const date = (s: string | null): string =>
  s ? new Date(s).toLocaleString(locale.value) : t('connectors.never')
const batchStatus = (status: string): string =>
  ['staging', 'validated', 'needs_confirmation', 'failed', 'applied'].includes(status)
    ? t('connectors.batchStates.' + status)
    : t('connectors.unknown')
const run = (r: ConnectorRun | null): string =>
  r
    ? t('connectors.batch', { rows: r.rows, at: date(r.at) }) +
      (r.status === 'needs_confirmation' ? ' · ' + t('connectors.needsConfirmation') : '')
    : t('connectors.noRecord')
const refresh = async (): Promise<void> => {
  request?.abort()
  const current = new AbortController()
  request = current
  loading.value = true
  error.value = false
  try {
    const items = await loadConnectors(props.slug, current.signal)
    if (!current.signal.aborted) {
      cards.value = items
      now.value = Date.now()
    }
  } catch {
    if (!current.signal.aborted) {
      cards.value = []
      error.value = true
    }
  } finally {
    if (!current.signal.aborted) loading.value = false
  }
}
watch(
  () => props.slug,
  () => {
    cards.value = []
    void refresh()
  },
  { immediate: true },
)
onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now()
  }, 15000)
})
onUnmounted(() => {
  request?.abort()
  clearInterval(timer)
})
</script>
<style scoped>
.integrations {
  max-width: 56rem;
}
.integrations header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}
.connector {
  padding: 1rem 1.25rem;
  border: 1px solid var(--color-border-2);
  border-radius: 0.5rem;
  margin-block: 1rem;
}
.connector h3,
.connector h4 {
  margin-block: 0.4rem;
}
.connector li {
  margin-block: 0.25rem;
}
</style>
