<template>
  <section v-if="kinds.length" class="import-progress" :aria-label="tr('coverage')">
    <header><h4>{{ tr('coverage') }}</h4><p>{{ tr('coverageHint') }}</p></header>
    <aside v-if="card.preparationIssue" class="blocked">
      <strong>{{ tr('blocked') }}</strong> · <time :datetime="card.preparationIssue.at">{{ date(card.preparationIssue.at) }}</time>
      <p>{{ tr('block_' + card.preparationIssue.reason) }}</p>
    </aside>
    <article v-for="row in kinds" :key="row.kind" class="batch">
      <div class="batch-title"><h5>{{ tr(row.kind) }}</h5>
        <span class="ws-badge" :data-tone="row.coverage?.state">{{ tr(row.coverage?.state ?? 'unknown') }}</span></div>
      <template v-if="row.coverage">
        <p>{{ tr('asOf') }} · <time :datetime="row.coverage.observedAt">{{ date(row.coverage.observedAt) }}</time></p>
        <p>{{ t('initialImport.summary', { total: num(row.coverage.total), unit: tr(row.kind === 'directory' ? 'totalDirectory' : 'totalTheses') }) }}</p>
        <template v-if="row.coverage.verified !== null && row.coverage.pending !== null">
          <dl class="tallies">
            <div v-for="[key, value] in tallies(row.coverage)" :key="key"><dt>{{ tr(key) }}</dt><dd>{{ num(value) }}</dd></div>
          </dl>
          <p v-if="row.coverage.held || row.coverage.pending">{{ tr('reasonHeld') }}</p>
        </template>
        <p v-else>{{ tr('noReceipt') }}</p>
        <p class="caveat" :class="{ 'new-source':row.freshness === 'newSource' }">{{ tr(row.freshness) }}<template v-if="row.revisionAt"> · {{ date(row.revisionAt) }}</template></p>
        <details><summary>{{ tr('batchId') }}</summary><code>{{ row.coverage.batchKey }}</code></details>
      </template>
      <p v-else>{{ tr('noSnapshot') }}</p>
      <details v-if="row.coverage?.state !== 'complete'" class="guide" :open="canManage && !row.coverage && kinds.length === 1">
        <summary>{{ tr('guide') }}</summary>
        <p v-if="!row.current">{{ tr('healthHold') }}</p>
        <p v-if="row.kind === 'directory' && !card.directory">{{ tr('dirUnlinked') }}</p>
        <p v-if="row.kind === 'theses' && !card.theses">{{ tr('thesisUnlinked') }}</p>
        <p>{{ tr(row.kind === 'directory' ? 'dirPrepare' : 'thesisPrepare') }}</p>
        <span v-if="!canManage">{{ tr('checkOwner') }}</span>
        <div v-else class="actions">
          <a v-if="row.kind === 'directory'" :href="dirUrl(row.runId)">{{ tr(row.runId ? 'reviewBatch' : 'prepareDir') }}</a>
          <a :href="base + '#system-credentials'">{{ tr('credentials') }}</a>
        </div>
      </details>
      <a v-if="canManage && row.runId && row.coverage?.state === 'awaiting'" :href="dirUrl(row.runId)">{{ tr('reviewBatch') }}</a>
    </article>
  </section>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Connector, ConnectorCoverage } from '@/api/connectors'

const props = defineProps<{card: Connector; slug: string; canManage: boolean; now: number}>()
const {t,locale} = useI18n()
const tr = (key: string): string => t('initialImport.' + key)
const date = (value: string): string => new Date(value).toLocaleString(locale.value)
const num = (n: number): string => n.toLocaleString(locale.value)
const base = computed(() => '/admin/institutions/'+encodeURIComponent(props.slug))
const dirUrl = (run: string | null): string => base.value+'/governance?tab=directory'+(run ? '&run='+encodeURIComponent(run) : '')
const tallies = (c: ConnectorCoverage): [string,number][] => [
  ['received',c.verified ?? 0], ['pending',c.held+(c.pending ?? 0)], ['omitted',c.omitted],
  ['outstanding',c.total-(c.verified ?? 0)-(c.pending ?? 0)-c.held-c.omitted],
]
const kinds = computed(() => (['directory','theses'] as const).flatMap(kind => {
  const feeds = props.card.items.filter(i => i.kind === kind)
  if (!feeds.length) return []
  const coverage = props.card.coverage?.find(c => c.kind === kind)
  const revision = props.card.sourceRevisions?.find(r => r.kind === kind)
  const healthy = props.card.credentialStatus === 'active' && !!props.card.staleAt &&
    Date.parse(props.card.staleAt) > props.now && feeds.every(i => i.result === 'readable')
  const current = healthy && (!coverage || Date.parse(coverage.observedAt) + props.card.expectedHours * 3600000 > props.now)
  const latest = props.card.directory?.latest
  const runId = kind !== 'directory' ? null : coverage ? coverage.runId :
    latest && ['validated','needs_confirmation'].includes(latest.status) ? latest.id : null
  const comparable = coverage?.sourceRevision && revision && Date.parse(revision.observedAt) >= Date.parse(coverage.observedAt) &&
    Date.parse(revision.observedAt) + props.card.expectedHours * 3600000 > props.now && healthy
  const freshness = comparable ? (revision.revision === coverage.sourceRevision ? 'sameSource' : 'newSource') : current ? 'unverifiedNew' : 'historical'
  return [{kind,coverage,current,runId,freshness,revisionAt:comparable ? revision.observedAt : null}]
}))
</script>
<style scoped>
.import-progress { display:grid; gap:12px; margin-block:18px; container-type:inline-size; }
.import-progress h4,.batch h5,.batch p,.tallies {margin:0}
.batch {min-width:0; padding:14px 16px; display:grid; gap:8px; border:1px solid var(--scholar-divider,#d8e1ea); border-radius:12px;}
.new-source { font-weight:650;color:#794800!important; }
.blocked {padding:10px 14px;border-inline-start:3px solid #a86800;background:#fff5dd;color:#573b0d}
.batch-title,.actions {display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;}
.batch h5 {font-size:1rem}.batch p,.guide span,.tallies dt {font-size:.875rem; color:var(--scholar-text-2,#465469);line-height:1.55}
.tallies {display:grid; grid-template-columns:repeat(4,minmax(0,1fr));background:var(--scholar-bg-sidebar,#f5f7fa);border-radius:8px;padding:10px;gap:10px;}
.tallies dd {margin:2px 0 0;font-size:1.15rem;font-weight:650;font-variant-numeric:tabular-nums}
.batch details>summary {cursor:pointer;font-weight:600}.batch code {overflow-wrap:anywhere}.guide[open] {display:grid;gap:6px}
.actions {justify-content:flex-start;gap:16px}.batch a {text-underline-offset:3px}.ws-badge[data-tone="complete"] {color:#185635;background:#e4f3e9}
.ws-badge[data-tone="partial"],.ws-badge[data-tone="awaiting"] {color:#704100;background:#fff0d6}.ws-badge[data-tone="failed"] {color:#8b2424;background:#ffebeb}
@container (max-width: 460px){.tallies {grid-template-columns:repeat(2,minmax(0,1fr))}.batch {padding:12px}.batch-title{align-items:flex-start}}
</style>
