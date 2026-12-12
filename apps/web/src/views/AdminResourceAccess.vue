<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuth } from '@/composables/useAuth'
import { readAccess, savePolicy, intervene, type AccessReport, type AccessRow, type Intervention, type Limits, type ReportView } from '@/api/resourceAccess'
import ResourceAccessPolicy from '@/components/ResourceAccessPolicy.vue'

const { t, locale } = useI18n()
const label = (key: string, params: Record<string, string | number> = {}): string => t('resourceAccess.' + key, params)
const time = (iso: string): string => new Date(iso).toLocaleString(locale.value, { dateStyle: 'short', timeStyle: 'short' })
const { token } = useAuth()
const report = ref<AccessReport>()
const view = ref<ReportView | 'policy'>('overview')
const tabs = ['overview', 'accounts', 'resources', 'alerts', 'history', 'policy'] as const
const metrics = ['readers', 'files', 'previews', 'downloads', 'warnings', 'blocked'] as const
const series = ['previews', 'downloads', 'blocked'] as const
const peak = computed(() => Math.max(1, ...(report.value?.trend ?? []).map(d => d.previews + d.downloads + d.blocked)))
const days = ref(7)
const kind = ref('all')
const offset = ref(0)
const q = ref('')
const query = ref('')
const selected = ref<AccessRow>()
const reason = ref('')
const action = ref<Intervention>('hold')
const minutes = ref(60)
const busy = ref(false)
const message = ref('')
const failed = ref(false)
const resource = computed(() => view.value === 'resources')
const at = ref(Date.now())
const active = (row: AccessRow): string => {
  if (row.action && row.until && Date.parse(row.until) > at.value) return label(row.action) + ' · ' + time(row.until)
  return row.cooldown && Date.parse(row.cooldown) > at.value ? label('cooling') + ' · ' + time(row.cooldown) : ''
}
const open = (row: AccessRow): void => {
  selected.value = row
  reason.value = ''
  minutes.value = 60
  action.value = active(row) ? 'reset' : 'hold'
  message.value = ''
}
let request: AbortController | undefined
const load = async (start = 0, saved = false): Promise<void> => {
  request?.abort()
  request = new AbortController()
  const { signal } = request
  busy.value = true
  failed.value = false
  message.value = ''
  selected.value = undefined
  offset.value = start
  report.value = undefined
  try {
    const result = await readAccess({
      view: view.value === 'policy' ? 'overview' : view.value, days: days.value,
      kind: view.value === 'history' ? 'all' : kind.value, offset: start, q: query.value || undefined,
    }, signal)
    if (signal.aborted) return
    if (!result.manage) view.value = 'overview'
    report.value = result
    at.value = Date.now()
    if (saved) message.value = 'saved'
  } catch {
    if (!signal.aborted) failed.value = true
  } finally {
    if (!signal.aborted) busy.value = false
  }
}
const switchView = async (next: typeof view.value): Promise<void> => {
  if (busy.value) return
  view.value = next
  query.value = q.value = ''
  await load()
}
const search = async (): Promise<void> => {
  query.value = q.value.trim()
  await load()
}
const apply = async (write: () => Promise<void>): Promise<void> => {
  if (busy.value || !report.value?.manage) return
  const current = request
  busy.value = true
  message.value = ''
  try {
    await write()
    if (!current?.signal.aborted) await load(0, true)
  } catch {
    if (!current?.signal.aborted) {
      busy.value = false
      message.value = 'error'
    }
  }
}
const save = async (settings: Limits, note: string): Promise<void> => {
  const snapshot = report.value
  if (snapshot?.settings) await apply(() => savePolicy(settings, snapshot.revision, note))
}
const adjust = async (): Promise<void> => {
  const row = selected.value
  if (row && reason.value.trim().length >= 3) {
    await apply(() => intervene(row, action.value, action.value === 'reset' ? 0 : minutes.value, reason.value.trim()))
  }
}
watch(token, async () => {
  view.value = 'overview'
  query.value = q.value = ''
  await load()
}, { immediate: true })
onBeforeUnmount(() => request?.abort())
</script>

<template>
  <section class="access-page" :aria-busy="busy">
    <router-link to="/admin">{{ label('back') }}</router-link>
    <header>
      <div><h1>{{ label('title') }}</h1><p>{{ label('hint') }}</p></div>
      <button :disabled="busy" @click="load(offset)">{{ label('refresh') }}</button>
    </header>
    <nav v-if="report?.manage">
      <button v-for="tab in tabs" :key="tab" :disabled="busy" :data-view="tab"
        :aria-pressed="tab === view" @click="switchView(tab)">{{ label(tab) }}</button>
    </nav>
    <p v-if="message" role="status" :class="message === 'saved' ? 'saved' : 'invalid'">{{ label(message) }}</p>
    <p v-if="failed" role="alert" class="invalid">{{ label('failure') }}</p>
    <p v-else-if="!report" role="status">{{ label('loading') }}</p>
    <template v-else>
      <div v-if="view !== 'policy'" class="filters">
        <select v-model.number="days" :aria-label="label('period')" :disabled="busy" @change="load()">
          <option v-for="n in [1, 7, 30, 90]" :key="n" :value="n">{{ label('days', { n }) }}</option>
        </select>
        <select v-if="view !== 'history'" v-model="kind" :aria-label="label('kind')" :disabled="busy" @change="load()">
          <option v-for="k in ['all', 'paper', 'thesis']" :key="k" :value="k">{{ label(k) }}</option>
        </select>
      </div>
      <template v-if="view === 'overview'">
        <dl class="metrics">
          <div v-for="key in metrics" :key="key" :class="{ risk: (key === 'blocked' || key === 'warnings') && report.summary[key] }">
            <dt>{{ label(key) }}</dt><dd>{{ report.summary[key].toLocaleString(locale) }}</dd>
          </div>
        </dl>
        <section class="panel">
          <h2>{{ label('trend') }}</h2>
          <p>{{ label('trendHint') }}</p>
          <div v-if="report.trend.length" class="chart">
            <div class="day legend"><span /><span v-for="k in series" :key="k" :class="k">{{ label(k) }}</span></div>
            <div v-for="day in [...report.trend].reverse()" :key="day.date" class="day">
              <time :datetime="day.date">{{ day.date.slice(5) }}</time>
              <span v-for="k in series" :key="k">{{ day[k] }}</span>
              <div class="bars" aria-hidden="true"><i v-for="k in series" :key="k" :class="k" :style="{ width: day[k] / peak * 100 + '%' }" /></div>
            </div>
          </div>
          <p v-else class="empty">{{ label('empty') }}</p>
        </section>
        <p v-if="!report.manage">{{ label('private') }}</p>
      </template>
      <ResourceAccessPolicy v-else-if="view === 'policy' && report.settings" class="panel"
        :settings="report.settings" :busy="busy" @save="save" />
      <section v-else-if="report.manage" class="panel">
        <template v-if="view === 'history'">
          <article v-for="entry in report.history" :key="entry.id">
            <strong>{{ label(entry.action) }}{{ entry.target ? ' · ' + entry.target : '' }}</strong>
            <p>{{ entry.actor }} · {{ time(entry.at) }} {{ entry.until ? label('until', { time: time(entry.until) }) : '' }}</p>
            <div>{{ entry.reason }}</div>
          </article>
        </template>
        <template v-else>
          <form class="search" @submit.prevent="search">
            <input v-model="q" type="search" maxlength="100" :disabled="busy"
              :aria-label="label('search')" :placeholder="label(resource ? 'resourceSearch' : 'accountSearch')" />
            <button :disabled="busy">{{ label('search') }}</button>
          </form>
          <p v-if="view === 'alerts'">{{ label('alertNote') }}</p>
          <article v-for="row in report.items" :key="row.id">
            <div class="row">
              <div>
                <strong>{{ row.label }}</strong>
                <p>{{ resource ? label(row.detail) : row.detail }} · {{ time(row.last) }}</p>
                <p v-if="!resource && active(row)" class="risk">{{ active(row) }}</p>
                <p v-if="view === 'alerts' && row.signal">{{ label(row.signal) }}</p>
              </div>
              <dl class="counts">
                <div v-for="k in series" :key="k"><dt>{{ label(k) }}</dt><dd>{{ row[k] }}</dd></div>
                <div v-if="view === 'alerts'"><dt>{{ label('warnings') }}</dt><dd>{{ row.warnings }}</dd></div>
                <div v-else-if="resource"><dt>{{ label('readers') }}</dt><dd>{{ row.readers }}</dd></div>
                <div v-else><dt>{{ label('files') }}</dt><dd>{{ row.files }}</dd></div>
              </dl>
              <button v-if="!resource && selected?.id !== row.id" :disabled="busy" @click="open(row)">{{ label('manage') }}</button>
            </div>
            <form v-if="selected?.id === row.id" class="intervention" @submit.prevent="adjust">
              <div class="filters">
                <label>{{ label('action') }}
                  <select v-model="action">
                    <option value="hold">{{ label('hold') }}</option>
                    <option v-if="row.action !== 'hold' || !active(row)" value="boost">{{ label('boost') }}</option>
                    <option value="reset">{{ label('reset') }}</option>
                  </select>
                </label>
                <label v-if="action !== 'reset'">{{ label('duration') }}
                  <select v-model.number="minutes">
                    <option v-for="n in [15, 60, 240, 1440, 10080]" :key="n" :value="n">
                      {{ n < 60 ? label('minutes', { n }) : label('hours', { n: n / 60 }) }}
                    </option>
                  </select>
                </label>
              </div>
              <p>{{ label(action === 'boost' ? 'boostHint' : action === 'reset' ? 'resetHint' : 'impact') }}</p>
              <label>{{ label('reason') }}<textarea v-model="reason" required minlength="3" maxlength="500" rows="2" /></label>
              <div class="filters">
                <button type="submit" class="primary" :disabled="busy || reason.trim().length < 3">{{ label('confirm') }}</button>
                <button type="button" :disabled="busy" @click="selected = undefined">{{ label('cancel') }}</button>
              </div>
            </form>
          </article>
        </template>
        <p v-if="!report.total" class="empty">{{ label('empty') }}</p>
        <div v-if="offset || report.total > 20" class="filters">
          <button :disabled="busy || offset === 0" @click="load(offset - 20)">{{ label('prev') }}</button>
          {{ offset / 20 + 1 }} / {{ Math.ceil(report.total / 20) }}
          <button :disabled="busy || offset + 20 >= report.total" @click="load(offset + 20)">{{ label('next') }}</button>
        </div>
      </section>
      <p v-if="view !== 'policy' && view !== 'history'" class="note">{{ label('note') }}</p>
    </template>
  </section>
</template>

<style scoped>
.access-page {
  container-type:inline-size;
  width:100%; max-width:1200px; margin:auto; padding:clamp(16px,3vw,38px); box-sizing:border-box;
  color:var(--scholar-text-1); font-size:14px; line-height:1.55; overflow-wrap:anywhere;
  --line:1px solid var(--scholar-divider);
  --blue:var(--scholar-primary);
}
header, nav, .filters, .search, .row, .counts { display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
header, .row { justify-content:space-between; }
header { margin:8px 0 22px; }
h1 { font-size:clamp(24px,3vw,30px); margin:0 0 4px; }
.access-page :deep(h2) { font-size:18px; margin:0; }
.access-page :deep(p), dt { color:var(--scholar-text-2); margin:0; }
a { color:var(--blue); font-weight:600; }
.access-page :deep(label) { display:grid; gap:6px; color:var(--scholar-text-2); }
.access-page :deep(:where(button, input:not([type=checkbox]), select, textarea)) {
  font:inherit; color:inherit; background:white; min-height:38px; border:1px solid var(--scholar-border-input);
  border-radius:9px; padding:7px 12px; min-width:0; max-width:100%; box-sizing:border-box;
}
.access-page :deep(button) { color:var(--blue); cursor:pointer; font-weight:600; }
.access-page :deep(button:hover:not(:disabled)) { border-color:var(--blue); background:var(--scholar-primary-light); color:var(--blue); }
.access-page :deep(button.primary) { background:var(--blue); color:white; }
.access-page :deep(button:disabled) { cursor:not-allowed; opacity:.55; }
.access-page :deep(:focus-visible) { outline:2px solid var(--blue); outline-offset:2px; }
nav { gap:4px; padding-bottom:8px; border-bottom:var(--line); margin-bottom:20px; }
.access-page nav button { color:var(--scholar-text-2); border:0; }
.access-page nav button[aria-pressed=true] { background:#eaf3ff; color:var(--blue); }
.panel, .metrics { border:var(--line); border-radius:16px; padding:clamp(16px,3cqw,26px); margin:16px 0; background:white; }
.metrics { display:grid; grid-template-columns:repeat(6,1fr); gap:16px; background:var(--scholar-bg-sidebar); }
dd { margin:0; font-size:24px; font-weight:650; font-variant-numeric:tabular-nums; }
.access-page :deep(.invalid), .access-page .risk { color:#a34514; }
.access-page .saved { color:#00644c; }
.access-page :is(.saved,.invalid) { padding:12px 0; }
.chart { max-height:420px; overflow:auto; margin-top:16px; }
.day { display:grid; grid-template-columns:70px repeat(3, minmax(80px, 1fr)) 3fr; align-items:center; gap:10px; padding:9px 0; }
.legend { font-size:13px; position:sticky; top:0; background:white; }
.bars { height:10px; display:flex; background:#f2f5f8; border-radius:5px; overflow:hidden; }
.previews { --series:#1767ab; }
.downloads { --series:#138077; }
.blocked { --series:#b24e13; }
.bars i, .legend span[class]::before { background:var(--series); }
.legend span[class]::before { content:''; display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:5px; }
.access-page .empty { padding:42px 0; text-align:center; }
.search { margin-bottom:14px; flex-wrap:nowrap; }
.search input, .row > div { flex:1; min-width:0; }
.row > div { flex-basis:175px; }
.search + p { padding-bottom:14px; }
article { padding:16px 0; border-top:var(--line); }
article:last-of-type { padding-bottom:0; }
.counts { gap:18px; text-align:right; margin:0; }
.counts dd { font-size:17px; }
.note, article p, dt { font-size:13px; }
.intervention { display:grid; gap:14px; margin-top:14px; padding:16px; background:var(--scholar-bg-sidebar); border-radius:12px; }
@container (max-width:850px) {
  .metrics { grid-template-columns:repeat(3,1fr); }
  .row > div { flex-basis:100%; }
  .counts { text-align:left; }
}
@container (max-width:570px) {
  .day { grid-template-columns:50px repeat(3,1fr); gap:6px; font-size:12px; }
  .bars { grid-column:1/-1; height:6px; }
  .legend { font-size:12px; }
  .metrics { grid-template-columns:repeat(2,1fr); }
  .counts { display:grid; grid-template-columns:repeat(2,1fr); flex:auto; gap:10px; }
  .access-page nav { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); }
  .access-page nav button { padding-inline:2px; font-size:13px; }
  header { position:relative; }
  header button { position:absolute; right:0; top:0; }
  h1 { padding-right:90px; margin-bottom:10px; }
}
</style>
