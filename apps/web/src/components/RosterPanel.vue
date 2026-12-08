<template>
  <section class="ws-panel roster">
    <header class="ws-intro">
      <div>
        <h2>{{ t('roster.title') }}</h2>
        <p>{{ t('roster.hint') }}</p>
      </div>
      <button :aria-expanded="editing" :disabled="busy || !settings" @click="togglePolicy">
        {{ t('roster.settings') }}
      </button>
    </header>
    <RosterPolicyEditor
      v-if="editing && settings"
      :settings="settings"
      @invalidate="invalidate"
      @preview="previewPolicy"
    />
    <p v-if="error" role="alert" class="ws-message">
      {{ error }} <button @click="reload">{{ t('adminHome.retry') }}</button>
    </p>
    <p v-if="saved" role="status" class="ws-message">{{ t('roster.applied') }}</p>
    <form class="ws-card filters" @submit.prevent="setFilter">
      <label
        >{{ t('roster.search') }}<input v-model.trim="q" type="search" maxlength="100"
      /></label>
      <div class="filter-buttons">
        <button
          type="button"
          :aria-expanded="advanced"
          aria-controls="roster-more-filters"
          @click="advanced = !advanced"
        >
          {{ t('roster.moreFilters') }}<span v-if="filterCount"> · {{ filterCount }}</span></button
        ><button class="ws-primary" type="submit" :disabled="busy">{{ t('roster.filter') }}</button>
        <button
          v-if="dirtyFilter || Object.values(filter).some((v) => v !== undefined)"
          type="button"
          :disabled="busy"
          @click="reset"
        >
          {{ t('roster.reset') }}
        </button>
      </div>
      <div v-show="advanced" id="roster-more-filters" class="more-filters">
        <label
          >{{ t('roster.identity')
          }}<select v-model="code">
            <option value="">{{ t('roster.all') }}</option>
            <option v-for="c in codes" :key="c" :value="c">{{ identity(c) }}</option>
          </select></label
        >
        <label
          >{{ t('roster.units')
          }}<input
            v-model.trim="unit"
            :disabled="missing"
            maxlength="200"
            :placeholder="t('roster.unitFilter')"
        /></label>
        <label
          >{{ t('roster.works')
          }}<select v-model="works">
            <option value="">{{ t('roster.all') }}</option>
            <option value="yes">{{ t('roster.some') }}</option>
            <option value="no">{{ t('roster.none') }}</option>
          </select></label
        >
        <label
          >{{ t('roster.listing')
          }}<select v-model="listing">
            <option value="">{{ t('roster.all') }}</option>
            <option value="yes">{{ t('roster.listed') }}</option>
            <option value="no">{{ t('roster.hidden') }}</option>
          </select></label
        >
        <label class="inline"
          ><input v-model="missing" type="checkbox" />{{ t('roster.unassigned') }}</label
        >
        <label class="inline"
          ><input v-model="queued" type="checkbox" />{{ t('roster.queued') }}</label
        >
      </div>
    </form>
    <div class="ws-card">
      <div class="ws-row">
        <h3>{{ t('roster.count', { count: total }) }}</h3>
        <span>{{ t('roster.page', { page, total: pages }) }}</span>
      </div>
      <details class="count-note">
        <summary>{{ t('roster.countHelp') }}</summary>
        <p>{{ t('roster.scopeNotice') }}</p>
      </details>
      <p v-if="dirtyFilter" role="status">{{ t('roster.applyFilter') }}</p>
      <p v-else-if="loading" role="status">{{ t('common.loading') }}</p>
      <p v-else-if="!rows.length" role="status">{{ t('roster.noResults') }}</p>
      <template v-else>
        <div class="actions">
          <button :disabled="busy" @click="selectPage">{{ t('roster.selectPage') }}</button
          ><button :disabled="busy || total > 5000" @click="selectAll">
            {{ t('roster.allMatches') }}
          </button>
        </div>
        <section v-if="count" class="bulk" :aria-label="t('roster.bulk')">
          <strong>{{ t('roster.selected', { count }) }}</strong>
          <select v-model="mode" :disabled="busy" :aria-label="t('roster.bulk')">
            <option v-for="m in modes" :key="m" :value="m">{{ t('roster.' + m) }}</option>
          </select>
          <button :disabled="busy" @click="previewSelection">{{ t('roster.preview') }}</button
          ><button :disabled="busy" @click="clearSelection">{{ t('roster.clear') }}</button
          ><small>{{ t('roster.selection') }}</small>
        </section>
        <div class="scroll" tabindex="0" role="region" :aria-label="t('roster.title')">
          <table>
            <thead>
              <tr>
                <th scope="col">{{ t('roster.selectPage') }}</th>
                <th
                  v-for="col in ['name', 'units', 'identity', 'works', 'listing']"
                  :key="col"
                  scope="col"
                >
                  {{ t('roster.' + col) }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in rows" :key="p.id">
                <td>
                  <input
                    type="checkbox"
                    :aria-label="p.name"
                    :checked="all || selected.includes(p.id)"
                    :disabled="busy || all"
                    @change="toggle(p.id)"
                  />
                </td>
                <th scope="row">
                  <button type="button" class="ws-text-action" aria-haspopup="dialog" @click="openPerson(p)">
                    {{ p.name }}
                  </button>
                  <small v-if="p.queued">{{ t('roster.queued') }}</small>
                </th>
                <td>{{ p.units.join(' · ') || t('roster.unassigned') }}</td>
                <td>{{ p.codes.map(identity).join(' · ') }}</td>
                <td>{{ p.works }}</td>
                <td>
                  <span class="state" :class="{ on: p.listed }">{{
                    t(p.listed ? 'roster.listed' : 'roster.hidden')
                  }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <nav class="actions">
          <button :disabled="page <= 1 || busy" @click="changePage(-1)">
            {{ t('roster.previous') }}</button
          ><button :disabled="page >= pages || busy" @click="changePage(1)">
            {{ t('roster.next') }}
          </button>
        </nav>
      </template>
    </div>
    <details class="ws-card">
      <summary>{{ t('roster.audit') }}</summary>
      <p v-if="!events.length">{{ t('roster.emptyAudit') }}</p>
      <ul>
        <li v-for="e in events" :key="e.revision">
          {{ t('roster.revision', { n: e.revision }) }} ·
          {{ t(e.kind === 'policy' ? 'roster.rules' : 'roster.bulk') }} · +{{ e.added }} / −{{
            e.removed
          }}
          · {{ new Date(e.at).toLocaleString() }}
        </li>
      </ul>
    </details>
    <details
      v-if="canCorrect"
      class="ws-card"
      @toggle="historyOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary>{{ t('roster.history') }}</summary>
      <PersonnelHistoryPanel v-if="historyOpen" :slug="slug" />
    </details>
    <dialog ref="details" :aria-label="t('roster.details')" @close="closePerson">
      <template v-if="person"
        ><div class="ws-row">
          <h2>{{ person.name }}</h2>
          <button @click="details?.close()">{{ t('roster.close') }}</button>
        </div>
        <dl>
          <dt>{{ t('roster.identity') }}</dt>
          <dd>{{ person.codes.map(identity).join(' · ') }}</dd>
          <dt>{{ t('roster.units') }}</dt>
          <dd>{{ person.units.join(' · ') || t('roster.unassigned') }}</dd>
          <dt>{{ t('roster.current') }}</dt>
          <dd>{{ t(person.active ? 'roster.active' : 'roster.inactive') }}</dd>
          <dt>{{ t('roster.savedRule') }}</dt>
          <dd>{{ t(person.exception ? 'roster.' + person.exception : 'roster.byRule') }}</dd>
          <dt>{{ t('roster.works') }}</dt>
          <dd>{{ person.works }}</dd>
        </dl>
        <details
          v-if="canCorrect"
          @toggle="correctOpen = ($event.target as HTMLDetailsElement).open"
        >
          <summary>{{ t('roster.correction') }}</summary>
          <PersonnelHistoryPanel
            v-if="correctOpen"
            :slug="slug"
            :initial-person="person.id"
            @changed="changedPerson = true"
          /></details
      ></template>
    </dialog>
    <dialog ref="confirm" :aria-label="t('roster.preview')" @close="invalidate">
      <template v-if="pending"
        ><h2>{{ t('roster.preview') }}</h2>
        <strong>{{ t('roster.impact', { ...pending.impact }) }}</strong>
        <p>{{ t('roster.safe') }}</p>
        <p v-if="pending.change.kind === 'policy'">
          {{ t('roster.audience') }}: {{ t('roster.' + pending.change.policy.audience) }}
        </p>
        <p v-else>{{ t('roster.' + pending.change.mode) }}</p>
        <div class="actions">
          <button :disabled="busy" class="ws-primary" @click="apply">{{ t('roster.apply') }}</button
          ><button :disabled="busy" @click="confirm?.close()">{{ t('roster.cancel') }}</button>
        </div></template
      >
    </dialog>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import PersonnelHistoryPanel from './PersonnelHistoryPanel.vue'
import RosterPolicyEditor from './RosterPolicy.vue'
import {
  codes,
  rosterGet,
  rosterPost,
  type RosterChange,
  type RosterRow,
  type RosterFilters,
  type RosterImpact,
  type RosterSettings,
  type RosterPolicy,
  type RosterEvent,
} from '@/api/roster'
const props = defineProps<{ slug: string; canCorrect: boolean }>()
const { t } = useI18n(),
  lifetime = new AbortController()
const identity = (code: string): string =>
  t(code === 'unknown' ? 'roster.unknown' : 'personnel.codes.' + code)
const settings = ref<RosterSettings | null>(null),
  events = ref<RosterEvent[]>([]),
  rows = ref<RosterRow[]>([]),
  total = ref(0),
  page = ref(1),
  pages = computed(() => Math.max(1, Math.ceil(total.value / 25)))
const q = ref(''),
  code = ref(''),
  unit = ref(''),
  missing = ref(false),
  works = ref(''),
  listing = ref(''),
  filter = ref<RosterFilters>({})
const advanced = ref(false)
const filterCount = computed(
  () => Object.entries(filter.value).filter(([k, v]) => k !== 'q' && v !== undefined).length,
)
const queued = ref(false)
const busy = ref(false),
  loading = ref(false),
  error = ref(''),
  saved = ref(false),
  editing = ref(false),
  historyOpen = ref(false),
  correctOpen = ref(false)
const modes = ['include', 'exclude', 'auto', 'queue', 'unqueue'] as const,
  mode = ref<(typeof modes)[number]>('auto'),
  selected = ref<string[]>([]),
  all = ref(false),
  count = computed(() => (all.value ? total.value : selected.value.length))
const details = ref<HTMLDialogElement | null>(null),
  confirm = ref<HTMLDialogElement | null>(null),
  person = ref<RosterRow | null>(null),
  pending = ref<{ change: RosterChange; impact: RosterImpact } | null>(null)
let sequence = 0,
  request = 0
const invalidate = (): void => {
  sequence++
  pending.value = null
  if (confirm.value?.open) confirm.value.close()
}
const clearSelection = (): void => {
  selected.value = []
  all.value = false
  invalidate()
}
const toggle = (id: string): void => {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((x) => x !== id)
    : [...selected.value, id]
  invalidate()
}
const selectPage = (): void => {
  all.value = false
  selected.value = rows.value.map((p) => p.id)
  invalidate()
}
const selectAll = (): void => {
  all.value = true
  selected.value = []
  invalidate()
}
watch(mode, invalidate)
const showError = (e: unknown): void => {
  if (!lifetime.signal.aborted)
    error.value = e instanceof Error ? e.message : t('governance.failed')
}
const load = async (): Promise<void> => {
  const n = ++request
  loading.value = true
  error.value = ''
  clearSelection()
  try {
    const d = await rosterGet<{ total: number; items: RosterRow[] }>(
      props.slug,
      '',
      lifetime.signal,
      { ...filter.value, page: page.value },
    )
    if (n !== request) return
    rows.value = d.items
    total.value = d.total
    if (page.value > pages.value) {
      page.value = pages.value
      await load()
    }
  } catch (e) {
    if (n === request) {
      rows.value = []
      total.value = 0
      showError(e)
    }
  } finally {
    if (n === request) loading.value = false
  }
}
const reload = async (): Promise<void> => {
  await load()
  try {
    const [s, h] = await Promise.all([
      rosterGet<RosterSettings>(props.slug, '/settings', lifetime.signal),
      rosterGet<RosterEvent[]>(props.slug, '/events', lifetime.signal),
    ])
    settings.value = s
    events.value = h
  } catch (e) {
    showError(e)
  }
}
const draftFilter = computed<RosterFilters>(() => ({
  queued: queued.value || undefined,
  q: q.value || undefined,
  code: code.value || undefined,
  unit: missing.value ? undefined : unit.value || undefined,
  unassigned: missing.value || undefined,
  hasWorks: works.value ? works.value === 'yes' : undefined,
  listed: listing.value ? listing.value === 'yes' : undefined,
}))
const dirtyFilter = computed(
  () => JSON.stringify(filter.value) !== JSON.stringify(draftFilter.value),
)
watch(draftFilter, clearSelection, { flush: 'sync' })
const setFilter = (): void => {
  page.value = 1
  filter.value = { ...draftFilter.value }
  void load()
}
const reset = (): void => {
  q.value = code.value = unit.value = works.value = listing.value = ''
  missing.value = false
  queued.value = false
  setFilter()
}
const changePage = (n: number): void => {
  page.value += n
  void load()
}
const changedPerson = ref(false)
const closePerson = (): void => {
  person.value = null
  if (changedPerson.value) {
    changedPerson.value = false
    void load()
  }
}
const openPerson = (p: RosterRow): void => {
  person.value = p
  correctOpen.value = false
  details.value?.showModal()
}
const togglePolicy = (): void => {
  editing.value = !editing.value
  invalidate()
}
const preview = async (change: RosterChange): Promise<void> => {
  if (busy.value) return
  const seq = ++sequence
  busy.value = true
  error.value = ''
  saved.value = false
  try {
    const impact = await rosterPost(props.slug, change, lifetime.signal)
    if (seq === sequence) {
      pending.value = { change, impact }
      confirm.value?.showModal()
    }
  } catch (e) {
    showError(e)
  } finally {
    busy.value = false
  }
}
const previewPolicy = (policy: RosterPolicy): void => {
  if (settings.value)
    void preview({ kind: 'policy', policy, expectedRevision: settings.value.revision })
}
const previewSelection = (): void => {
  void preview({
    kind: 'selection',
    mode: mode.value,
    target: all.value ? { filter: { ...filter.value } } : { ids: [...selected.value] },
  })
}
const apply = async (): Promise<void> => {
  const p = pending.value
  if (!p || busy.value) return
  busy.value = true
  try {
    await rosterPost(props.slug, p.change, lifetime.signal, p.impact.token)
    invalidate()
    editing.value = false
    await reload()
    saved.value = true
  } catch (e) {
    invalidate()
    showError(e)
  } finally {
    busy.value = false
  }
}
onMounted(reload)
onUnmounted(() => {
  lifetime.abort()
  sequence++
  request++
})
</script>
<style scoped>
.roster {
  display: grid;
  gap: 1rem;
  min-width: 0;
}
.ws-intro,
.actions,
.bulk,
.inline {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  flex-wrap: wrap;
}
.ws-intro {
  justify-content: space-between;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 0.6rem;
}
.filters > label {
  flex: 1 1 12rem;
}
.filter-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}
.count-note {
  font-size: 0.88rem;
  color: var(--ws-muted);
}
.more-filters {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr));
  align-items: end;
  gap: 0.8rem;
}
.filters label:not(.inline) {
  display: grid;
  gap: 0.25rem;
}
.actions {
  margin-block: 0.6rem;
}
.bulk {
  background: var(--ws-soft);
  padding: 0.75rem;
  border-radius: 10px;
}
.bulk small {
  flex-basis: 100%;
}
.scroll {
  overflow-x: auto;
  max-width: 100%;
}
table {
  width: 100%;
  border-collapse: collapse;
}
td,
th {
  padding: 0.65rem;
  text-align: start;
  border-bottom: 1px solid var(--ws-line);
}
thead {
  color: var(--ws-muted);
}
.roster th > .ws-text-action {
  width: 100%;
}
.state {
  border-radius: 1rem;
  padding: 0.12rem 0.5rem;
  background: var(--ws-soft);
  white-space: nowrap;
}
.state.on {
  background: #e2f4eb;
  color: #175736;
}
dialog {
  color: var(--ws-ink);
  border: 1px solid var(--ws-line);
  border-radius: 16px;
  width: min(46rem, 94vw);
  max-height: 86vh;
  overflow: auto;
  padding: clamp(1rem, 3vw, 2rem);
}
dialog::backdrop {
  background: #14284066;
}
dialog dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.6rem 1rem;
}
dialog dd {
  margin: 0;
}
.scroll:focus-visible {
  outline: 2px solid var(--ws-accent);
}
@media (max-width: 720px) {
  td,
  th {
    padding: 0.45rem;
  }
  .roster table {
    min-width: 35rem;
  }
}
</style>
