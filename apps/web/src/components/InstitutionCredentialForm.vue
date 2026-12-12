<template>
  <form class="credential-form" @submit.prevent="submit">
    <fieldset class="purpose-picker">
      <legend>{{ ui('purpose') }}</legend>
      <div class="purpose-options">
        <label v-for="purpose in purposes" :key="purpose" class="purpose-option" :class="{ selected: mode === purpose }">
          <input v-model="mode" type="radio" :name="uid" :value="purpose">
          <span><strong>{{ ui(purpose) }}</strong><small>{{ ui(purpose + 'Desc') }}</small></span>
        </label>
      </div>
    </fieldset>

    <div class="form-grid">
      <div class="field">
        <label :for="uid + '-name'">{{ $t('adminInstitutionContent.credentialNameLabel') }}</label>
        <a-input ref="nameInput" v-model="name" :input-attrs="{ id: uid + '-name', required: true, 'aria-describedby': uid + '-name-hint' }"
          :placeholder="ui(mode + 'Example', { institution: institution.name })" :max-length="100" />
        <small :id="uid + '-name-hint'">{{ ui(mode === 'report' ? 'reportNameHelp' : 'nameHelp') }}</small>
      </div>
      <div class="field">
        <label :for="uid + '-days'">{{ ui('expiry') }}</label>
        <a-input-number v-model="days" model-event="input" :input-attrs="{ id: uid + '-days', 'aria-describedby': uid + '-days-hint' }"
          :min="1" :max="365" :step="1" />
        <small :id="uid + '-days-hint'">{{ ui('expiryHelp') }}</small>
      </div>
    </div>

    <template v-if="mode === 'report'">
      <div class="field">
        <label :for="uid + '-hours'">{{ ui('freshness') }}</label>
        <a-input-number v-model="hours" model-event="input" class="short-input" :min="1" :max="720" :step="1"
          :input-attrs="{ id: uid + '-hours', 'aria-describedby': uid + '-hours-hint' }" />
        <small :id="uid + '-hours-hint'">{{ ui('freshnessHelp') }}</small>
      </div>
      <details class="advanced">
        <summary>{{ ui('advanced') }} <small>{{ ui('optional') }}</small></summary>
        <div class="field">
          <label :id="uid + '-link-label'">{{ $t('connectors.dirLink') }}</label>
          <a-select v-model="linkedId" :aria-labelledby="uid + '-link-label'" :options="linkOptions"
            :disabled="linkOptions.length === 1" />
          <small>{{ ui('linkHelp') }}</small>
          <small v-if="linkOptions.length === 1">{{ ui('noLinks') }}</small>
        </div>
        <div v-if="features.degreeTheses" class="field">
          <label :id="uid + '-theses-label'">{{ $t('initialImport.thesisLink') }}</label>
          <a-select v-model="thesisId" :aria-labelledby="uid + '-theses-label'" :options="thesisOptions" :disabled="thesisOptions.length === 1" />
        </div>
      </details>
    </template>
    <div v-else-if="mode === 'directory'" class="field">
      <label :id="uid + '-source-label'">{{ $t('governance.sourceName') }}</label>
      <p v-if="sourceState === 'loading'" role="status">{{ $t('common.loading') }}</p>
      <div v-else-if="sourceState === 'error'" class="field-feedback" role="alert">
        {{ ui('sourceError') }} <a-button size="small" @click="loadSources">{{ ui('retry') }}</a-button>
      </div>
      <p v-else-if="!sources.length" class="field-feedback">{{ ui('sourceEmpty') }}</p>
      <a-select v-else v-model="sourceId" :aria-labelledby="uid + '-source-label'"
        :placeholder="ui('sourcePlaceholder')" :options="sourceOptions" />
    </div>
    <fieldset v-else-if="mode==='imports'" class="scope-picker">
      <legend>{{ $t('adminInstitutionContent.credentialScopesLabel') }}</legend>
      <a-checkbox-group v-model="chosenScopes" class="scope-options">
        <a-checkbox v-for="scope in importScopes" :key="scope" :value="scope">
          {{ $t('adminInstitutionContent.credentialScopeDescriptions.' + scopeLabels[scope]) }}
        </a-checkbox>
      </a-checkbox-group>
    </fieldset>

    <div class="form-footer">
      <a-button html-type="submit" type="primary" :loading="creating" :disabled="Boolean(reason) || creating">
        {{ $t('adminInstitutionContent.createCredential') }}
      </a-button>
      <small aria-live="polite">{{ reason }}</small>
    </div>
  </form>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePublicConfig } from '@/composables/usePublicConfig'
import { loadDirectory, type DirectorySource } from '@/api/governance'
import type { createInstitutionApiCredential, InstitutionApiCredential, InstitutionDetailResponse } from '@/api/institutions'

type Payload = Parameters<typeof createInstitutionApiCredential>[1]
const props = defineProps<{
  institution: InstitutionDetailResponse
  credentials: InstitutionApiCredential[]
  creating: boolean
  locked: boolean
  limited: boolean
  reset: number
}>()
const emit = defineEmits<{ submit: [payload: Payload] }>()
const { t } = useI18n()
const ui = (key: string, args: Record<string, string> = {}): string =>
  t(({ theses:'initialImport.thesisCredential', thesesDesc:'initialImport.thesisCredentialDesc', thesesExample:'initialImport.thesisExample' } as Record<string,string>)[key] ?? ('adminInstitutionContent.credentialSetup.' + key), args)
const uid = useId()
const allPurposes = ['report', 'directory', 'theses', 'imports', 'suggest'] as const
const { features } = usePublicConfig()
const purposes = computed(() => allPurposes.filter(p => p !== 'theses' || features.value.degreeTheses))
const mode = ref<typeof allPurposes[number]>('report')
const importScopes = ['papers:import', 'scholars:import', 'imports:read'] as const
const scopeLabels = { 'papers:import': 'papersImport', 'scholars:import': 'scholarsImport', 'imports:read': 'importsRead' }
const chosenScopes = ref<Array<typeof importScopes[number]>>([...importScopes])
const name = ref('')
const nameInput = ref<{ focus: () => void } | null>(null)
const focusName = (): void => nameInput.value?.focus()
defineExpose({ focusName })
const days = ref<number>(90)
const hours = ref<number>(24)
const thesisId = ref('')
const thesisOptions = computed(() => [{label:t('connectors.none'),value:''},
  ...props.credentials.filter(c => c.status === 'active' && c.scopes.length === 1 && c.scopes[0] === 'theses:import').map(c => ({label:c.name,value:c.id}))])
watch(thesisOptions, options => { if (!options.some(o => o.value === thesisId.value)) thesisId.value = '' })
const linkedId = ref('')
const sourceId = ref('')
const sources = ref<DirectorySource[]>([])
const sourceState = ref<'loading' | 'ready' | 'error'>('ready')
const sourceOptions = computed(() => sources.value.map(source => ({ label: source.name, value: source.id })))
const linkOptions = computed(() => [
  { label: t('connectors.none'), value: '' },
  ...props.credentials.filter(c => c.status === 'active' && c.scopes.includes('directory:sync')).map(c => ({ label: c.name, value: c.id })),
])
watch(linkOptions, options => {
  if (!options.some(option => option.value === linkedId.value)) linkedId.value = ''
})
watch(() => props.reset, () => { name.value = '' })
let request = 0
const loadSources = async (): Promise<void> => {
  const seq = ++request
  sources.value = []
  sourceId.value = ''
  sourceState.value = 'loading'
  try {
    const { sources: list } = await loadDirectory(props.institution.slug)
    if (seq !== request) return
    sources.value = list.filter(source => source.enabled)
    if (sources.value.length === 1) sourceId.value = sources.value[0]!.id
    sourceState.value = 'ready'
  } catch {
    if (seq === request) sourceState.value = 'error'
  }
}
watch(mode, value => {
  ++request
  if (value === 'directory') void loadSources()
})
const inRange = (n: number, max: number): boolean => Number.isInteger(n) && n >= 1 && n <= max
const reason = computed((): string => {
  if (props.locked) return ui('unsaved')
  if (props.limited) return ui('limit')
  if (!name.value.trim()) return ui('needName')
  if (!inRange(days.value, 365)) return ui('badExpiry')
  if (mode.value === 'report' && !inRange(hours.value, 720)) return ui('badHours')
  if (mode.value === 'directory' && !sourceId.value) return ui('needSource')
  if (mode.value === 'imports' && !chosenScopes.value.length) return ui('needScope')
  return ''
})
const submit = (): void => {
  if (props.creating || reason.value) return
  const base = { name: name.value.trim(), expiresInDays: days.value }
  if (mode.value === 'report') {
    emit('submit', { ...base, scopes: ['integrations:report'], reporting: {
      ...(thesisId.value && features.value.degreeTheses ? {thesisCredentialId: thesisId.value} : {}),
      expectedHours: hours.value, ...(linkedId.value ? { directoryCredentialId: linkedId.value } : {}),
    } })
  } else if (mode.value === 'theses') {
    if (features.value.degreeTheses) emit('submit', { ...base, scopes:['theses:import'] })
  } else if (mode.value === 'suggest') {
    emit('submit', { ...base, scopes:['claims:suggest'] })
  } else if (mode.value === 'directory') {
    emit('submit', { ...base, scopes: ['directory:sync'], directorySourceId: sourceId.value })
  } else {
    emit('submit', { ...base, scopes: [...chosenScopes.value] })
  }
}
</script>

<style scoped>
.credential-form, .field { display: grid; min-width: 0; gap: 6px; align-content: start; }
.credential-form { gap: 20px; margin-top: 20px; }
fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
legend, .field > label { font-size: 14px; font-weight: 650; color: var(--scholar-text-1); }
legend { margin-bottom: 8px; }
.purpose-options { display: grid; gap: 8px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.purpose-option { display: flex; gap: 9px; align-items: flex-start; padding: 12px; border: 1px solid var(--scholar-border-input); border-radius: 10px; cursor: pointer; }
.purpose-option.selected, .purpose-option:hover { border-color: var(--scholar-primary); }
.purpose-option.selected { background: var(--scholar-primary-light); }
.purpose-option:focus-within, summary:focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 2px; }
.purpose-option input { flex: none; margin-top: 4px; accent-color: var(--scholar-primary); }
.purpose-option strong, .purpose-option small { display: block; }
.purpose-option small { margin-top: 3px; }
.form-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 16px; }
small, .field-feedback { color: var(--scholar-text-2); font-size: 13px; line-height: 1.5; }
.credential-form :deep(.arco-input-number), .credential-form :deep(.arco-select) { width: 100%; }
.field :deep(.arco-input-wrapper), .field :deep(.arco-select-view) { min-height: 36px; }
.form-footer :deep(.arco-btn) { border-radius: 8px; min-height: 36px; }
.form-footer :deep(.arco-btn-primary:not(.arco-btn-disabled)) { background-color: var(--scholar-primary); }
.credential-form :deep(.short-input) { max-width: 14rem; }
.advanced { padding: 10px 14px; border: 1px solid var(--scholar-divider); border-radius: 10px; background: var(--scholar-bg-sidebar); }
summary { cursor: pointer; font-weight: 600; }
summary small { font-weight: 400; margin-inline-start: 6px; }
.advanced .field { margin-top: 12px; }
.field-feedback { padding: 10px 12px; border-inline-start: 3px solid var(--scholar-border-input); background: var(--scholar-bg-sidebar); }
.scope-options, .form-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
@container credentials (max-width: 610px) {
  .purpose-options, .form-grid { grid-template-columns: 1fr; }
  .purpose-option { padding: 10px 12px; }
}
</style>
