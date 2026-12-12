<template>
  <section class="ws-panel">
    <header class="ws-intro">
      <h2>{{ $t('governance.directory') }}</h2>
      <p>{{ $t('governance.directoryNotice') }}</p>
    </header>
    <div v-if="error" role="alert">{{ error }}
      <button v-if="!state" type="button" :disabled="busy" @click="refreshState">{{ $t('adminHome.retry') }}</button>
    </div>
    <p v-if="loading" role="status">{{ $t('common.loading') }}</p>
    <template v-if="state">
      <DirectoryWriterPanel ref="writerPanel" :key="state.writer.revision" :state="state" :busy="busy"
        :saved="writerSaved" :needs-refresh="writerNeedsRefresh" @change="saveWriter" @refresh="refreshState" />
      <section class="ws-card">
        <div class="ws-row">
          <h3>{{ $t('governance.admission') }}</h3>
          <span class="ws-badge">{{ $t('workspace.inEffect') }}</span>
        </div>
        <p>
          {{
            $t(
              state.policy.admissionMode === 'sso'
                ? 'governance.ssoAdmission'
                : 'governance.directoryAdmission',
            )
          }}
          ·
          {{
            $t(
              state.policy.requireAppointment
                ? 'workspace.appointmentOn'
                : 'workspace.appointmentOff',
            )
          }}
        </p>
        <details class="ws-disclosure">
          <summary>{{ $t('workspace.editPolicy') }}</summary>
          <form @submit.prevent="savePolicy">
            <label
              >{{ $t('governance.admission')
              }}<select v-model="policy.admissionMode">
                <option value="sso">{{ $t('governance.ssoAdmission') }}</option>
                <option value="directory">{{ $t('governance.directoryAdmission') }}</option>
              </select></label
            >
            <label
              ><input v-model="policy.requireAppointment" type="checkbox" />{{
                $t('governance.requireAppointment')
              }}</label
            >
            <label
              >{{ $t('governance.reason') }}<input v-model="policy.notes" required maxlength="2000"
            /></label>
            <button :disabled="busy">{{ $t('governance.savePolicy') }}</button>
          </form>
        </details>
      </section>
      <section class="ws-card">
        <h3>{{ $t('workspace.sources') }}</h3>
        <p v-if="!state.sources.length" class="ws-note">{{ $t('workspace.sourceHint') }}</p>
        <details ref="sourceEditor" class="ws-disclosure">
          <summary>{{ $t('governance.sourceSettings') }}</summary>
          <form class="settings-form" @submit.prevent="saveSource">
            <label
              >{{ $t('governance.sourceKey')
              }}<input v-model="source.key" required pattern="[a-z0-9_-]+" maxlength="64"
            /></label>
            <label
              >{{ $t('governance.sourceName')
              }}<input v-model="source.name" required maxlength="100"
            /></label>
            <label
              ><input v-model="source.enabled" type="checkbox" />{{
                $t('governance.enabled')
              }}</label
            >
            <label
              ><input v-model="source.authoritative" type="checkbox" />{{
                $t('governance.authoritative')
              }}</label
            >
            <label
              ><input
                v-model="source.deactivateMissing"
                type="checkbox"
                :disabled="!source.authoritative"
              />{{ $t('governance.deactivateMissing') }}</label
            >
            <label
              >{{ $t('governance.maxDeactivation')
              }}<input
                v-model.number="source.maxDeactivationPercent"
                type="number"
                min="0"
                max="100"
                required
            /></label>
            <label
              >{{ $t('governance.syncInterval')
              }}<input
                v-model.number="source.expectedIntervalHours"
                type="number"
                min="1"
                max="720"
                required
            /></label>
            <button :disabled="busy">{{ $t('governance.saveSource') }}</button>
          </form>
        </details>
        <ul v-if="state.sources.length" class="source-list">
          <li v-for="item in state.sources" :key="item.id">
            <strong>{{ item.name }}</strong> —
            <span>{{ item.id === state.writer.sourceId ? $t('personnel.writerTitle') : $t('personnel.previewOnly') }}</span> ·
            {{ sourceStatus(item) }}
            <button @click="editSource(item)">{{ $t('governance.edit') }}</button>
          </li>
        </ul>
      </section>
      <section v-if="state.sources.length" class="ws-card">
        <h3>{{ $t('governance.importDirectory') }}</h3>
        <p>{{ $t('initialImport.previewOnly') }}</p>
        <form @submit.prevent="preview">
          <label
            >{{ $t('governance.sourceName')
            }}<select v-model="selectedSource" required>
                <option v-for="item in state.sources" :key="item.id" :value="item.id" :disabled="!item.enabled">
                {{ item.name }}
              </option>
            </select></label
          >
          <label
            >{{ $t('governance.syncMode')
            }}<select v-model="mode">
              <option value="incremental">{{ $t('governance.incremental') }}</option>
              <option value="full">{{ $t('governance.full') }}</option>
            </select></label
          >
          <label
            >{{ $t('governance.standardJson')
            }}<input type="file" accept="application/json,.json" required @change="selectFile"
          /></label>
          <button class="ws-primary" :disabled="busy || !file || !selectedSource">
            {{ $t('governance.validate') }}
          </button>
        </form>
      </section>
      <p v-if="busy && !loading" role="status">{{ $t('governance.working') }}</p>
      <section class="ws-card import-history">
        <h3>{{ $t('workspace.recent') }}</h3>
        <p v-if="initialRun && !state.runs.some(r => r.id === initialRun)" role="status">{{ $t('initialImport.batchMissing') }}</p>
        <p v-if="!state.runs.length" class="ws-note">{{ $t('workspace.noRuns') }}</p>
        <div v-else class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{{ $t('governance.sequence') }}</th>
                <th>{{ $t('governance.state') }}</th>
                <th>{{ $t('governance.changeCounts') }}</th>
                <th>{{ $t('governance.actions') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="run in state.runs" :key="run.id" :ref="el => markTarget(el, run.id)" :class="{ 'target-run': run.id === targetRun }" tabindex="-1">
                <td :data-label="$t('governance.sequence')">{{ run.sequence }} / {{ run.expectedRows }}<p class="ws-note">{{ sourceName(run.sourceId) }}</p></td>
                <td :data-label="$t('governance.state')">
                  {{ statusLabel(run.status) }}
                  <p v-if="['validated', 'needs_confirmation'].includes(run.status) && !canApply(run)" class="ws-note">{{ $t('personnel.restage') }}</p>
                  <p v-if="run.error">{{ run.error }}</p>
                </td>
                <td :data-label="$t('governance.changeCounts')">
                  {{ run.createdCount }} / {{ run.updatedCount }} / {{ run.deactivatedCount }}
                </td>
                <td class="batch-actions">
                  <button :disabled="busy" @click="inspectRun(run)">
                    {{ $t('governance.rowDetails') }}</button
                  ><button v-if="canApply(run)" :disabled="busy" @click="selectApply(run)">
                    {{ $t('governance.apply') }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="state.runs.length">{{ $t('governance.syncHistoryLimit') }}</p>
        <section v-if="inspected">
          <h3>{{ $t('governance.rowDetails') }}</h3>
          <ul>
            <li v-for="row in records" :key="row.id">
              {{ row.kind }} · {{ row.externalId }} — {{ row.error || row.outcome }}
              <details>
                <summary>{{ $t('governance.standardJson') }}</summary>
                <h4>{{ $t('governance.before') }}</h4>
                <pre>{{ JSON.stringify(row.previousSnapshot ?? null, null, 2) }}</pre>
                <h4>{{ $t('governance.after') }}</h4>
                <pre>{{ JSON.stringify(row.payload, null, 2) }}</pre>
              </details>
            </li>
          </ul>
          <button
            v-if="recordOffset"
            :disabled="busy"
            @click="inspectRun(inspected, Math.max(0, recordOffset - 100))"
          >
            {{ $t('governance.previousPage') }}</button
          ><button
            v-if="records.length === 100"
            :disabled="busy"
            @click="inspectRun(inspected, recordOffset + 100)"
          >
            {{ $t('governance.more') }}
          </button>
        </section>
        <form v-if="applying" ref="confirmationForm" tabindex="-1" class="confirmation" @submit.prevent="apply">
          <h4>{{ $t('initialImport.batchHeading', { sequence: applying.sequence, source: sourceName(applying.sourceId) }) }}</h4>
          <p>{{ $t('initialImport.batchCounts', { rows: applying.expectedRows, created: applying.createdCount, updated: applying.updatedCount, ended: applying.deactivatedCount }) }}</p>
          <p>{{ $t('governance.applyWarning', { count: applying.deactivatedCount }) }}</p>
          <p>
            {{
              $t('personnel.endedFacts', {
                identities: applying.endedIdentityCount ?? 0,
                relationships: applying.endedRelationshipCount ?? 0,
              })
            }}
          </p>
          <label
            >{{ $t('governance.reason') }}<input v-model="applyNotes" required maxlength="2000"
          /></label>
          <label
            ><input v-model="confirmed" type="checkbox" required />{{
              $t('governance.confirmApply')
            }}</label
          >
          <button :disabled="busy || !confirmed || !applyNotes.trim()">
            {{ $t('governance.apply') }}</button
          ><button type="button" @click="applying = null">{{ $t('governance.cancel') }}</button>
        </form>
      </section>
      <details class="ws-card ws-risk">
        <summary>{{ $t('governance.suspension') }}</summary>
        <IdentityPersonPicker
          :slug="slug"
          :disabled="busy"
          :selected-id="suspendPerson?.id"
          @select="suspendPerson = $event"
        />
        <form class="settings-form" @submit.prevent="suspend">
          <label
            >{{ $t('governance.reason')
            }}<input v-model="suspendNotes" required maxlength="2000" /></label
          ><label
            ><input v-model="suspended" type="checkbox" />{{ $t('governance.suspended') }}</label
          >
          <p>{{ $t('governance.unsuspended') }}</p>
          <button :disabled="busy || !suspendPerson">{{ $t('governance.apply') }}</button>
        </form>
      </details>
    </template>
  </section>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  governanceBase,
  governancePost,
  governancePut,
  loadDirectory,
  stageDirectorySnapshot,
  type DirectoryState,
  type DirectorySource,
  type DirectoryRun,
} from '@/api/governance'
import IdentityPersonPicker from '@/components/IdentityPersonPicker.vue'
import DirectoryWriterPanel from '@/components/DirectoryWriterPanel.vue'
import type { IdentityPerson } from '@/api/identity'
import { apiClient } from '@/api/client'
const props = defineProps<{ slug: string; initialRun?: string }>()
const stagedId = ref('')
const targetRun = computed(() => stagedId.value || props.initialRun)
const confirmationForm = ref<HTMLElement | null>(null)
let focusedRun = ''
const markTarget = (el: unknown, id: string): void => {
  if (!(el instanceof HTMLElement) || targetRun.value !== id || focusedRun === id) return
  focusedRun = id
  void nextTick(() => el.focus())
}
const { t, te } = useI18n()
const state = ref<DirectoryState | null>(null)
const error = ref('')
const busy = ref(false)
const loading = ref(false)
const controller = new AbortController()
const writerPanel = ref<InstanceType<typeof DirectoryWriterPanel> | null>(null)
const writerSaved = ref(false)
const writerNeedsRefresh = ref(false)
const sourceEditor = ref<HTMLDetailsElement | null>(null)
const suspendPerson = ref<IdentityPerson | null>(null)
const suspendNotes = ref('')
const suspended = ref(true)
const inspected = ref<DirectoryRun | null>(null)
const records = ref<
  Array<{
    id: string
    kind: string
    externalId: string
    outcome: string
    error: string | null
    payload: unknown
    previousSnapshot: unknown
  }>
>([])
const recordOffset = ref(0)
const policy = reactive({
  admissionMode: 'sso' as 'sso' | 'directory',
  requireAppointment: false,
  notes: '',
})
const source = reactive({
  key: '',
  name: '',
  enabled: true,
  authoritative: false,
  deactivateMissing: false,
  maxDeactivationPercent: 10,
  expectedIntervalHours: 24,
})
const selectedSource = ref('')
const file = ref<File | null>(null)
const mode = ref<'full' | 'incremental'>('incremental')
const applying = ref<DirectoryRun | null>(null)
const applyNotes = ref('')
const confirmed = ref(false)
const statusLabel = (status: string): string =>
  te(`governance.status.${status}`) ? t(`governance.status.${status}`) : status
const sourceName = (id: string): string => state.value?.sources.find(item => item.id === id)?.name ?? ''
const sourceStatus = (item: DirectorySource): string => {
  if (!item.enabled) return t('routing.disabled')
  if (item.id !== state.value?.writer.sourceId) return t('governance.enabled')
  return t(item.overdue ? 'governance.overdue' : 'governance.current')
}
const canApply = (run: DirectoryRun): boolean =>
  !!state.value && ['validated', 'needs_confirmation'].includes(run.status) &&
  run.sourceId === state.value.writer.sourceId && run.writerRevision === state.value.writer.revision &&
  (!run.credentialId || state.value.credentials.some(item => item.id === run.credentialId && item.id === state.value?.writer.credentialId)) &&
  state.value.sources.some(item => item.enabled && item.id === run.sourceId && item.lastSequence < run.sequence)
const reload = async (): Promise<void> => {
  state.value = await loadDirectory(props.slug, controller.signal)
  writerNeedsRefresh.value = false
  writerSaved.value = false
  Object.assign(policy, state.value.policy)
  if (applying.value && !canApply(applying.value)) applying.value = null
}
const perform = async (operation?: () => Promise<unknown>): Promise<void> => {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await operation?.()
    await reload()
  } catch (cause) {
    if (!controller.signal.aborted)
      error.value = cause instanceof Error ? cause.message : t('governance.failed')
  } finally {
    busy.value = false
  }
}
const savePolicy = async (): Promise<void> =>
  perform(() =>
    governancePut(`${governanceBase(props.slug)}/directory/policy`, policy, controller.signal),
  )
const saveWriter = async (input: { sourceId: string | null; credentialId: string | null; expectedRevision: number; notes: string }): Promise<void> => {
  if (busy.value || writerNeedsRefresh.value) return
  busy.value = true
  writerSaved.value = false
  error.value = ''
  try {
    await governancePut(`${governanceBase(props.slug)}/directory/writer`, input, controller.signal)
    await reload()
    writerSaved.value = state.value?.writer.sourceId === input.sourceId && state.value?.writer.credentialId === input.credentialId
    if (!writerSaved.value) writerNeedsRefresh.value = true
    await nextTick()
    writerPanel.value?.focusSettings()
  } catch (cause) {
    if (!controller.signal.aborted) {
      // Never replay a write whose response was lost or whose revision has changed.
      writerNeedsRefresh.value = true
      error.value = cause instanceof Error ? cause.message : t('governance.failed')
    }
  } finally {
    busy.value = false
  }
}
const refreshState = async (): Promise<void> => {
  if (busy.value) return
  writerSaved.value = false
  await perform()
}
const saveSource = async (): Promise<void> =>
  perform(() =>
    governancePost(
      `${governanceBase(props.slug)}/directory/sources`,
      { ...source, deactivateMissing: source.authoritative && source.deactivateMissing },
      controller.signal,
    ),
  )
const editSource = (item: DirectorySource): void => {
  Object.assign(source, {
    key: item.key,
    name: item.name,
    enabled: item.enabled,
    authoritative: item.authoritative,
    deactivateMissing: item.deactivateMissing,
    maxDeactivationPercent: item.maxDeactivationPercent,
    expectedIntervalHours: item.expectedIntervalHours,
  })
  if (sourceEditor.value) sourceEditor.value.open = true
}
const inspectRun = async (run: DirectoryRun, offset = 0): Promise<void> =>
  perform(async () => {
    const result = await apiClient.get<{ data: { rows: typeof records.value } }>(
      `${governanceBase(props.slug)}/directory/sources/${run.sourceId}/runs/${run.id}`,
      { params: { offset }, signal: controller.signal },
    )
    inspected.value = run
    records.value = result.data.data.rows
    recordOffset.value = offset
  })
const suspend = async (): Promise<void> =>
  perform(async () => {
    if (!suspendPerson.value) return
    await governancePost(
      `${governanceBase(props.slug)}/directory/people/${suspendPerson.value.id}/suspension`,
      { suspended: suspended.value, notes: suspendNotes.value },
      controller.signal,
    )
    suspendPerson.value = null
    suspendNotes.value = ''
  })
const selectFile = (event: Event): void => {
  file.value = (event.target as HTMLInputElement).files?.[0] ?? null
}
const preview = async (): Promise<void> =>
  perform(async () => {
    const chosen = state.value?.sources.find((item) => item.id === selectedSource.value)
    if (!chosen || !file.value) return
    if (file.value.size > 30 * 1024 * 1024) throw new Error(t('governance.fileTooLarge'))
    const rows: unknown = JSON.parse(await file.value.text())
    if (!Array.isArray(rows) || rows.length > 100000) throw new Error(t('governance.invalidJson'))
    const result = await stageDirectorySnapshot(props.slug, chosen, rows, mode.value, controller.signal)
    stagedId.value = result.id
  })
const selectApply = (run: DirectoryRun): void => {
  applying.value = run
  applyNotes.value = ''
  confirmed.value = false
  void nextTick(() => confirmationForm.value?.focus())
}
const apply = async (): Promise<void> =>
  perform(async () => {
    if (!applying.value || !canApply(applying.value) || !confirmed.value || !applyNotes.value.trim()) return
    await governancePost(
      `${governanceBase(props.slug)}/directory/sources/${applying.value.sourceId}/runs/${applying.value.id}/apply`,
      { confirmDeactivation: true, notes: applyNotes.value },
      controller.signal,
    )
    applying.value = null
  })
onMounted(async () => {
  loading.value = true
  try {
    await reload()
  } catch (cause) {
    if (!controller.signal.aborted)
      error.value = cause instanceof Error ? cause.message : t('governance.failed')
  } finally {
    loading.value = false
  }
})
onUnmounted(() => controller.abort())
</script>
<style scoped>
.import-history { container: history / inline-size; }
.confirmation { padding:14px 16px; border-radius:10px; }
@container history (max-width: 510px) {
  .table-scroll {overflow:visible}
  table, tbody {display:block;width:100%}
  thead {position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
  tbody {display:grid;gap:10px}
  tbody tr {display:grid;gap:6px;padding:12px;border:1px solid var(--scholar-divider);border-radius:10px;}
  tbody td {display:flex;align-items:baseline;gap:8px;border:0;padding:0;flex-wrap:wrap;overflow-wrap:anywhere}
  tbody td[data-label]::before {content:attr(data-label);font-size:.8125rem;color:var(--scholar-text-2);min-width:6rem}
  tbody td p {margin:0}
  tbody .batch-actions {padding-top:6px;align-items:center}
}
.target-run { background: var(--scholar-primary-light, #eaf2fb); }
.target-run:focus-visible, .confirmation:focus-visible {outline:2px solid var(--scholar-primary);outline-offset:-2px;}
</style>
