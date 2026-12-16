<template>
  <details v-if="units.length" class="delegate-panel scholar-form">
    <summary>{{ t('delegate.title') }}</summary>
    <p>{{ t('delegate.hint') }}</p>
    <a class="template-link" href="/templates/unit-papers.xlsx" download="papers.xlsx">{{
      t('delegate.template')
    }}</a>
    <div class="delegate-fields">
      <p v-if="units.length === 1" class="delegate-unit">
        {{ t('governance.unit') }} · <strong>{{ units[0].name }}</strong>
      </p>
      <label v-else
        >{{ t('governance.unit') }}
        <select v-model="unitId" :disabled="busy || started" @change="clearBatch()">
          <option v-for="unit in units" :key="unit.id" :value="unit.id">{{ unit.name }}</option>
        </select>
      </label>
      <label
        >{{ t('delegate.package') }}
        <input ref="picker" type="file" accept=".xlsx,.zip" :disabled="busy" @change="choose"
      /></label>
    </div>
    <p v-if="selectedName" class="file-summary">{{ selectedName }}</p>
    <p v-if="busy" role="status">
      {{
        t(submitting ? 'delegate.sending' : 'delegate.checking', {
          count: submitting ? completed : items.length,
          total: totalRows,
        })
      }}
    </p>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="items.length">
      <h3>{{ t('delegate.results', { count: items.length }) }}</h3>
      <ol class="preview-rows">
        <li v-for="item in items" :key="item.key">
          <div class="line-title">
            <strong>{{ item.row.title }}</strong
            ><span>{{ t('delegate.row', { number: item.row.row }) }}</span>
          </div>
          <div>DOI: {{ item.row.doi }}</div>
          <div>{{ t('delegate.authors') }}: {{ item.names.join('、') || '—' }}</div>
          <fieldset v-if="!item.done && !item.issue" :disabled="busy">
            <label v-if="[0, 1, 2, 6].includes(item.row.paperType)">{{ t('publication.venue') }}
              <input v-model.trim="item.venue" maxlength="500" />
            </label>
            <label>{{ t('publication.authors') }}
              <textarea v-model="item.byline" :placeholder="t('publication.authorHint')" @input="item.checked = false" />
            </label>
            <label><input v-model="item.checked" type="checkbox" />{{ t('publication.confirmed') }}</label>
          </fieldset>
          <div>PDF: {{ item.row.pdfName || t('delegate.noPdf') }}</div>
          <strong v-if="item.issue" class="row-error"
            >{{ t('delegate.fix') }}: {{ item.issue }}</strong
          >
          <strong v-if="item.done" class="row-sent">{{ t('delegate.sent') }}</strong>
        </li>
      </ol>
      <button class="primary-action" :disabled="!canSubmit || busy" type="button" @click="submit">
        {{ t('delegate.confirm') }}
      </button>
      <router-link v-if="completed" to="/reviews?tab=applications">{{
        t('governance.applications')
      }}</router-link>
    </template>
  </details>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { apiClient } from '@/api/client'
import { uploadFile } from '@/api/files'
import type { IntakeRow } from '@/utils/delegated-package'
import '@/theme/native-forms.css'
interface Unit {
  id: string
  name: string
}
interface Line {
  byline: string
  checked: boolean
  venue: string
  row: IntakeRow
  names: string[]
  key: string
  issue: string
  done: boolean
  fileId?: string
}
const { t } = useI18n()
const units = ref<Unit[]>([]),
  unitId = ref(''),
  institutionId = ref('')
const items = ref<Line[]>([]),
  busy = ref(false),
  message = ref(''),
  error = ref('')
const picker = ref<HTMLInputElement | null>(null)
const selectedName = ref('')
const submitting = ref(false)
const totalRows = ref(0)
const completed = computed(() => items.value.filter((item) => item.done).length)
const started = computed(() => items.value.some((x) => x.done || x.fileId))
const canSubmit = computed(
  () =>
    items.value.length &&
    items.value.every(x => !x.issue && x.names.length && x.checked && x.byline.trim() &&
      (![0, 1, 2, 6].includes(x.row.paperType) || x.venue)) &&
    items.value.some((x) => !x.done),
)
let files = new Map<string, File>()
const life = new AbortController()
const base = '/v1/papers/delegated'
const clearBatch = (resetPicker = true): void => {
  items.value = []
  files.clear()
  message.value = ''
  error.value = ''
  selectedName.value = ''
  totalRows.value = 0
  if (resetPicker && picker.value) picker.value.value = ''
}
const reason = (e: unknown): string => (e instanceof Error ? e.message : t('delegate.failed'))
const payload = (r: IntakeRow) => ({
  unitId: unitId.value,
  title: r.title,
  doi: r.doi,
  identifiers: r.identifiers,
  publishYear: r.publishYear,
  paperType: r.paperType,
  language: r.language,
})
onMounted(async () => {
  try {
    const { data } = await apiClient.get<{ data: { institutionId: string; units: Unit[] } }>(
      base + '/units',
      { signal: life.signal },
    )
    units.value = data.data.units
    institutionId.value = data.data.institutionId
    unitId.value = units.value[0]?.id ?? ''
  } catch {
    /* Standard individual upload remains available independently. */
  }
})
onUnmounted(() => life.abort())
const choose = async (e: Event): Promise<void> => {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  clearBatch(false)
  selectedName.value = file.name
  busy.value = true
  try {
    const { readIntakePackage } = await import('@/utils/delegated-package')
    const batch = await readIntakePackage(file)
    totalRows.value = batch.rows.length
    files = batch.pdfs
    for (const row of batch.rows) {
      if (life.signal.aborted) return
      const line: Line = { row, byline: '', venue: '', checked: false, key: crypto.randomUUID(), names: [], done: false, issue: '' }
      try {
        const result = await apiClient.post<{ data: { names: string[] } }>(
          base + '/preview',
          payload(row),
          { signal: life.signal },
        )
        line.names = result.data.data.names
      } catch (err) {
        line.issue = reason(err)
      }
      items.value.push(line)
    }
    message.value = items.value.some((item) => item.issue)
      ? t('delegate.correctFile')
      : t('delegate.preview')
  } catch (err) {
    error.value = reason(err)
  } finally {
    busy.value = false
  }
}
const submit = async (): Promise<void> => {
  if (!canSubmit.value || busy.value) return
  submitting.value = true
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    for (const item of items.value) {
      if (item.done || life.signal.aborted) continue
      const pdf = files.get(item.row.pdfName)
      try {
        if (pdf && !item.fileId)
          item.fileId = (await uploadFile(pdf, 'paper', institutionId.value, life.signal)).id
        await apiClient.post(
          base + '/submit',
          {
            ...payload(item.row),
            byline: item.byline.split(/\r?\n/u).map(name => name.trim()).filter(Boolean),
            authorsComplete: item.checked,
            venue: item.venue || undefined,
            idempotencyKey: item.key,
            ...(item.fileId ? { fileId: item.fileId } : {}),
          },
          { signal: life.signal },
        )
        item.done = true
      } catch (err) {
        throw new Error(t('delegate.rowFailed', { row: item.row.row, error: reason(err) }))
      }
    }
    message.value = t('delegate.sent')
  } catch (err) {
    error.value = reason(err)
  } finally {
    busy.value = false
    submitting.value = false
  }
}
</script>
<style scoped>
.delegate-panel {
  padding: 18px 22px;
  margin-bottom: 20px;
  background: white;
  color: #27394b;
  border: 1px solid #d6dee8;
  border-radius: 12px;
}
.delegate-panel .template-link,
.delegate-panel a {
  color: var(--scholar-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.delegate-panel .delegate-unit {
  align-self: center;
  overflow-wrap: anywhere;
}
.delegate-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
  gap: 12px;
}
.delegate-panel summary {
  color: var(--scholar-primary);
  padding-block: 4px;
}
.preview-rows {
  list-style: none;
  padding: 0;
}
.preview-rows li {
  display: grid;
  gap: 3px;
  padding: 12px;
  border: 1px solid var(--scholar-divider);
  border-radius: 8px;
}
fieldset { display: grid; gap: 8px; padding: 10px 0; border: 0; min-width: 0; }
fieldset input:not([type="checkbox"]), fieldset textarea { width: 100%; box-sizing: border-box; padding: 8px; border-radius: 6px; border: 1px solid var(--scholar-border-input); }
.line-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.line-title span,
.file-summary {
  color: var(--scholar-text-2);
}
.row-error {
  color: #923d30;
}
.row-sent {
  color: #24644a;
}
summary {
  cursor: pointer;
  font-weight: 650;
}
.delegate-panel p,
.delegate-panel li {
  margin: 0.6em 0;
}
.delegate-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 14px;
}
label {
  display: grid;
  gap: 6px;
}
select,
input,
button {
  font: inherit;
}
button,
select {
  border: 1px solid #aac0d4;
  border-radius: 6px;
  padding: 7px 10px;
}
button {
  margin-inline-end: 10px;
}
ol {
  padding-inline-start: 22px;
  max-height: 20rem;
  overflow: auto;
  overflow-wrap: anywhere;
}
[role='alert'] {
  color: #923d30;
}
</style>
