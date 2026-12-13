<template>
  <section class="admin-panel intake" id="intake">
    <header>
      <h2>{{ t('intake.queue') }} <small v-if="result">· {{ result.total }}</small></h2>
      <a-button size="small" :loading="busy" @click="load(0)">{{ t('intake.refresh') }}</a-button>
    </header>
    <p>{{ t('intake.hint') }}</p>
    <nav :aria-label="t('intake.queue')">
      <button v-for="key in filters" :key="key" type="button" :disabled="busy" :aria-pressed="key === filter" @click="select(key)">
        {{ t('intake.' + key) }}
      </button>
    </nav>
    <p v-if="failed" role="alert">{{ t('intake.failed') }}</p>
    <p v-else-if="busy && !result" role="status">{{ t('common.loading') }}</p>
    <p v-else-if="!result?.items.length" class="empty">{{ t('intake.empty') }}</p>
    <article v-for="item in result?.items" :key="item.caseId">
      <div class="main">
        <p>{{ t('intake.' + item.kind) }} · {{ item.source }} <span v-if="item.reference">· {{ item.reference }}</span></p>
        <strong>{{ item.title }}</strong>
        <RecordStateFacts v-if="item.state" :state="item.state" />
        <p v-if="item.issue" class="issue">{{ t('intake.' + item.issue) }}</p>
        <p v-else-if="!item.collected">{{ t('intake.unverified') }}</p>
      </div>
      <div class="actions">
        <router-link v-if="item.kind === 'degree_thesis'" :to="'/theses/' + item.subjectId + '/edit'">{{ t('degreeTheses.checkDraft') }}</router-link>
        <a-button v-if="item.state?.review === 'not_submitted' && !item.collected && item.issue !== 'changes_requested' && item.issue !== 'review_required' && item.issue !== 'verify_participants'" :disabled="busy" @click="choose(item, 'collect')">{{ t('intake.collect') }}</a-button>
        <a-button v-if="item.kind === 'paper' && item.state?.review === 'not_submitted'" :disabled="busy" @click="choose(item, 'review')">{{ t('intake.review') }}</a-button>
      </div>
      <form v-if="selection?.caseId === item.caseId" @submit.prevent="decide(item)">
        <label>
          {{ t('intake.' + selection.action + 'Hint') }}
          <input v-model.trim="reason" :disabled="busy" required minlength="3" maxlength="1000" :placeholder="t('intake.reason')" />
        </label>
        <div class="actions">
          <a-button :disabled="busy" @click="selection = null">{{ t('intake.cancel') }}</a-button>
          <a-button type="primary" :loading="busy" :disabled="reason.length < 3" html-type="submit">{{ t('intake.' + selection.action) }}</a-button>
        </div>
        <p v-if="rejected" class="issue" role="alert">{{ t('intake.rejected') }}</p>
      </form>
    </article>
    <footer v-if="result && (offset > 0 || result.total > 20)">
      <a-button :disabled="busy || offset === 0" @click="load(offset - 20)">{{ t('degreeTheses.previousPage') }}</a-button>
      <a-button :disabled="busy || offset + 20 >= result.total" @click="load(offset + 20)">{{ t('degreeTheses.nextPage') }}</a-button>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Message } from '@arco-design/web-vue'
import RecordStateFacts from '@/components/RecordStateFacts.vue'
import type { RecordState } from '@/api/record-state'
import { apiClient } from '@/api/client'

interface Item {
  caseId: string
  versionId: string
  subjectId: string
  kind: 'degree_thesis' | 'paper'
  title: string
  source: string
  reference: string | null
  issue: string | null
  state: RecordState
  collected: boolean
}
interface Result { items: Item[]; total: number }
type Action = 'collect' | 'review'
const { t } = useI18n()
const url = '/v1/institutions/intake/queue'
const filters = ['all', 'issues', 'unverified', 'collected'] as const
const filter = ref<typeof filters[number]>('all')
const offset = ref(0)
const result = ref<Result | null>(null)
const selection = ref<{ caseId: string; action: Action } | null>(null)
const reason = ref('')
const busy = ref(false)
const failed = ref(false)
const rejected = ref(false)
const load = async (start: number): Promise<void> => {
  selection.value = null
  busy.value = true
  failed.value = false
  result.value = null
  try {
    const res = await apiClient.get<{ data: Result }>(url, { params: { filter: filter.value, offset: start } })
    result.value = res.data.data
    offset.value = start
  } catch { failed.value = true } finally { busy.value = false }
}
const select = (key: typeof filters[number]): void => {
  filter.value = key
  void load(0)
}
const choose = (item: Item, action: Action): void => {
  selection.value = { caseId: item.caseId, action }
  reason.value = ''
  rejected.value = false
}
const decide = async (item: Item): Promise<void> => {
  if (!selection.value || selection.value.caseId !== item.caseId || busy.value || reason.value.length < 3) return
  busy.value = true
  try {
    await apiClient.post(url + '/' + item.caseId, { versionId: item.versionId, action: selection.value.action, reason: reason.value })
    Message.success(t('intake.done'))
    await load(0)
  } catch { rejected.value = true } finally { busy.value = false }
}
onMounted(() => load(0))
</script>

<style scoped>
.intake { color: var(--scholar-text-1); overflow-wrap: anywhere; line-height: 1.6; }
header, article, footer, nav, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
header, article { justify-content: space-between; }
h2 { font-size: 18px; margin: 0; }
nav { margin: 16px 0; }
nav button { border: none; border-radius: 8px; font: inherit; font-size: 14px; background: transparent; color: var(--scholar-text-2); padding: 7px 12px; cursor: pointer; }
nav button[aria-pressed=true] { background: var(--scholar-primary-light); color: var(--scholar-primary); font-weight: 600; }
p { font-size: 13px; margin: 4px 0; color: var(--scholar-text-2); }
.empty { padding: 14px; background: var(--scholar-bg-sidebar); border-radius: 10px; text-align: center; }
.issue { color: rgb(var(--orange-7)); }
article { padding: 14px 0; border-top: 1px solid var(--scholar-divider); }
.main { flex: 1 1 300px; min-width: 0; }
strong { font-size: 15px; }
a { color: var(--scholar-primary); font-size: 14px; }
form { width: 100%; background: var(--scholar-bg-sidebar); border-radius: 10px; padding: 14px; font-size: 14px; }
input { display: block; width: 100%; padding: 9px; margin: 8px 0; border: 1px solid var(--scholar-divider); border-radius: 8px; font: inherit; }
footer, form .actions { justify-content: flex-end; }
</style>
