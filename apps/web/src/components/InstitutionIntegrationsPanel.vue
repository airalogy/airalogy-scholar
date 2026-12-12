<template>
  <section class="ws-panel" :aria-label="t('connectors.title')">
    <header class="ws-intro ws-row">
      <div>
        <h2>{{ t('workspace.feeds') }}</h2>
        <p>{{ t('connectors.notice') }}</p>
      </div>
      <button type="button" :disabled="loading" @click="refresh">
        <icon-refresh aria-hidden="true" />{{ t('connectors.refresh') }}
      </button>
    </header>
    <p v-if="error" role="alert">{{ t('connectors.loadError') }}</p>
    <p v-else-if="loading" role="status">{{ t('common.loading') }}</p>
    <section v-else-if="!cards.length" class="ws-card">
      <WorkspaceState
        :title="t('workspace.newConnection')"
        :description="t('workspace.emptyConnection')"
      >
        <template #icon><icon-link /></template>
      </WorkspaceState>
    </section>
    <article v-for="card in cards" :key="card.id" class="ws-card">
      <header class="ws-row">
        <h3>{{ card.name }}</h3>
        <span class="ws-badge" :data-health="connectorHealth(card, now)">{{
          t('connectors.status.' + connectorHealth(card, now))
        }}</span>
      </header>
      <p>
        {{ t('connectors.lastCheck') }}：{{ date(card.checkedAt) }} ·
        {{ t('connectors.interval', { hours: card.expectedHours })
        }}<span v-if="card.adapterVersion"> · {{ card.adapterVersion }}</span>
      </p>
      <p v-if="!card.items.length" class="ws-note">{{ t('connectors.awaitManifest') }}</p>
      <ul v-else class="feed-list">
        <li v-for="item in card.items" :key="item.key">
          <span>{{ item.name }}<small v-if="card.policy" class="feed-total">{{ item.sourceTotal == null ? t('connectors.noTotal') : t(item.kind === 'theses' ? 'connectors.thesisTotal' : item.kind === 'directory' ? 'connectors.directoryTotal' : 'connectors.sourceTotal', { count: item.sourceTotal.toLocaleString(locale) }) }}</small></span
          ><span class="ws-badge" :data-health="item.result">{{
            t('connectors.status.' + item.result)
          }}</span>
        </li>
      </ul>
      <p v-if="card.policy && !card.control?.enabled" class="ws-note">
        <span v-if="card.policy.checkEveryMinutes">{{ t('connectors.cadence', { minutes: card.policy.checkEveryMinutes }) }} </span>
        {{ t('connectors.next') }}: {{ card.policy.nextCheckAt ? date(card.policy.nextCheckAt) : t('connectors.notReported') }}
      </p>
      <ConnectorImportProgress :card="card" :slug="slug" :can-manage="!!canManage" :now="now" />
      <ConnectorHealthControls :card="card" :slug="slug" @changed="refresh" />
      <section v-if="card.policy && (card.policy.identityRule || card.policy.conflictRule || card.policy.absenceRule)" class="ws-section">
        <h4>{{ t('connectors.method') }}</h4>
        <p v-if="card.policy.identityRule">{{ t('connectors.' + card.policy.identityRule) }}</p>
        <p v-if="card.policy.conflictRule">{{ t('connectors.hold_for_review') }}</p>
        <p v-if="card.policy.absenceRule">{{ t('connectors.retain_on_incremental') }}</p>
      </section>
      <div class="ws-section">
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
      </div>
    </article>
  </section>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { IconLink, IconRefresh } from '@arco-design/web-vue/es/icon'
import WorkspaceState from './WorkspaceState.vue'
import ConnectorImportProgress from './ConnectorImportProgress.vue'
import ConnectorHealthControls from './ConnectorHealthControls.vue'
import { useI18n } from 'vue-i18n'
import {
  connectorHealth,
  loadConnectors,
  type Connector,
  type ConnectorRun,
} from '@/api/connectors'
const props = defineProps<{ slug: string; canManage?: boolean }>()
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
.feed-total { display: block; margin-top: 4px; }
.ws-card ul.feed-list {
  list-style: none;
  padding: 0;
}
.feed-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 9px 12px;
  background: #f6f8fa;
  border-radius: 8px;
}
[data-health='readable'] {
  color: #24644a;
  background: #e7f4ed;
}
[data-health='failed'],
[data-health='auth_failed'],
[data-health='invalid_data'],
[data-health='unavailable'] {
  color: #9c352c;
  background: #fff0ee;
}
[data-health='stale'],
[data-health='partial'] {
  color: #795415;
  background: #fff4d9;
}
[data-health='inactive'],
[data-health='unchecked'] {
  color: #465469;
  background: #eaf0f5;
}
</style>
