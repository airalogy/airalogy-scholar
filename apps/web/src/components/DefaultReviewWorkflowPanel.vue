<template>
  <section class="panel workflow-panel" aria-labelledby="workflow-title">
    <header>
      <h2 id="workflow-title">{{ settings ? t('degreeTheses.workflowTitle') : t('degreeTheses.workflowFor', { type: typeLabel }) }}</h2>
      <router-link v-if="!settings" class="manage-link" :to="settingsPath">
        {{ t('degreeTheses.workflowManage') }} →
      </router-link>
      <select v-else v-model="kind" class="workflow-kind" :aria-label="t('degreeTheses.workflowKind')" :disabled="editing || busy">
        <option value="degree_thesis">{{ t('degreeTheses.contentTypeThesis') }}</option>
        <option value="paper">{{ t('degreeTheses.contentTypePaper') }}</option>
      </select>
    </header>
    <div v-if="loadFailed" class="workflow-row" role="alert">
      <span>{{ t('degreeTheses.workflowLoadFailed') }}</span>
      <button type="button" @click="load">{{ t('degreeTheses.workflowRetry') }}</button>
    </div>
    <p v-else-if="!state" role="status">{{ t('common.loading') }}</p>
    <form v-else-if="settings && editing" @submit.prevent="save">
      <p class="editing-hint" role="status">
        <strong>{{ t('degreeTheses.workflowEditing') }}</strong>
        {{ t('degreeTheses.workflowSubtitle') }}
      </p>
      <fieldset :disabled="saving">
        <label class="workflow-name">
          {{ t('degreeTheses.workflowName') }}
          <input ref="nameInput" v-model="name" maxlength="100" required />
        </label>
        <div v-for="(step, index) in steps" :key="step.key" class="workflow-step">
          <span class="step-number">{{ index + 1 }}</span>
          <input v-model="step.name" :aria-label="t('degreeTheses.workflowStepName') + ' ' + (index + 1)"
            :placeholder="t('degreeTheses.workflowStepName')" maxlength="100" required />
          <select v-model="step.group" :aria-label="t('degreeTheses.workflowRole') + ' ' + (index + 1)">
            <option v-for="group in roleOptions" :key="group" :value="group">
              {{ roleLabel(group) }}
            </option>
          </select>
          <button v-if="steps.length > 1" class="remove-btn" type="button"
            :aria-label="t('governance.removeStage') + ' ' + (index + 1)" @click="steps.splice(index, 1)">×</button>
        </div>
        <button v-if="steps.length < 3" class="add-btn" type="button" @click="addStep">
          + {{ t('degreeTheses.addReviewStep') }}
        </button>
      </fieldset>
      <p v-if="state.status === 'simple' && !state.has_unit_workflow" class="intake-note">
        {{ t('degreeTheses.workflowIntake') }}
      </p>
      <p v-if="error" class="workflow-error" role="alert">{{ t(error) }}</p>
      <div class="workflow-actions">
        <button type="button" :disabled="saving" @click="cancel">{{ t('common.cancel') }}</button>
        <button class="primary-btn" type="submit" :disabled="saving || !changed">
          {{ saveLabel }}
        </button>
      </div>
    </form>
    <template v-else>
      <div class="workflow-row">
        <div class="summary" role="status">
          <span class="status" :class="state.status">{{ t('degreeTheses.workflowStatus.' + state.status) }}</span>
          <strong>{{ summary }}</strong>
        </div>
        <button v-if="editable" ref="editButton" :disabled="busy" class="edit-btn" type="button" @click="edit">
          {{ t(state.workflow ? 'degreeTheses.workflowEdit' : 'degreeTheses.workflowConfigure') }}
        </button>
        <router-link v-else-if="!settings && state.status === 'governed'" to="/reviews">{{ t('governance.tasks') }} →</router-link>
      </div>
      <ol v-if="state.status === 'active' && state.workflow">
        <li v-for="step in state.workflow.steps" :key="step.order">
          <span class="step-number">{{ step.order }}</span>
          <strong>{{ step.name }}</strong>
          <span>{{ roleLabel(groupKey(step.reviewer_roles)) }}</span>
        </li>
      </ol>
      <p v-if="state.has_unit_workflow">{{ t('degreeTheses.workflowUnit') }}</p>
      <p v-if="state.status === 'active' || state.status === 'simple'">
        {{ t(state.status === 'active' ? 'degreeTheses.workflowScope' : 'degreeTheses.workflowSimple') }}
      </p>
      <p v-else-if="settings && state.workflow">{{ t('degreeTheses.workflowShadowed', { name: state.workflow.name }) }}</p>
      <p v-if="settings && state.workflow && updated">
        {{ t('degreeTheses.workflowUpdated') }} <time :datetime="state.workflow.updated_at">{{ updated }}</time>
      </p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Message } from '@arco-design/web-vue'
import {
  getReviewWorkflow, saveReviewWorkflow, type ReviewWorkflowContentType, type ReviewWorkflowState,
} from '@/api/institutions'
import { governancePath } from '@/utils/governanceAccess'

const props = defineProps<{ slug: string; contentType: ReviewWorkflowContentType; settings?: boolean; busy?: boolean }>()
const emit = defineEmits<{ select: [kind: ReviewWorkflowContentType]; saved: []; editing: [active: boolean] }>()
const { t, locale } = useI18n()
const kind = computed({
  get: () => props.contentType,
  set: (value: ReviewWorkflowContentType) => {
    if (props.settings && !editing.value && !props.busy) emit('select', value)
  },
})
const typeLabel = computed(() => t(kind.value === 'paper' ? 'governance.paper' : 'governance.thesis'))
const settingsPath = computed(() => governancePath(props.slug) + '?tab=review&content=' + kind.value)
const state = ref<ReviewWorkflowState | null>(null)
const loadFailed = ref(false)
const editing = ref(false)
watch(editing, active => emit('editing', active), { flush: 'sync' })
const saving = ref(false)
const error = ref('')
const nameInput = ref<HTMLInputElement>()
const editButton = ref<HTMLButtonElement>()
const name = ref('')
interface EditStep { key: number; name: string; group: string }
const steps = ref<EditStep[]>([])
let stepId = 0
let request = 0

const groups = ['owner,admin', 'reviewer', 'owner,admin,reviewer']
const groupKey = (roles: string[]): string =>
  ['owner', 'admin', 'reviewer'].filter(role => roles.includes(role)).join(',')
const roleOptions = computed(() => [...new Set([
  ...groups, ...(state.value?.workflow?.steps.map(step => groupKey(step.reviewer_roles)) ?? []),
])])
const roleLabel = (group: string): string => {
  if (group === groups[0]) return t('degreeTheses.reviewerAdmins')
  if (group === groups[1]) return t('degreeTheses.reviewerExplicit')
  if (group === groups[2]) return t('degreeTheses.reviewerAll')
  if (!group) return t('common.unknown')
  return group.split(',').map(role => t('common.roles.institution.' + role)).join(' / ')
}
const summary = computed(() => {
  switch (state.value?.status) {
    case 'simple': return t('delegate.simple')
    case 'active': return state.value.workflow?.name
    case 'governed': return t('delegate.governed')
    case 'other': return state.value.effective_name
    case 'conflict': return t('degreeTheses.workflowConflict')
    default: return ''
  }
})
const updated = computed(() => {
  const date = new Date(state.value?.workflow?.updated_at ?? '')
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' })
})
const editable = computed(() => {
  if (!props.settings || !state.value || !['simple', 'active'].includes(state.value.status)) return false
  const saved = state.value.workflow
  if (!saved) return state.value.status === 'simple'
  return saved.steps.length > 0 && saved.steps.length <= 3 && saved.steps.every(({ reviewer_roles: roles }) =>
    roles.length > 0 && roles.every(role => ['owner', 'admin', 'reviewer'].includes(role)))
})
const load = async (): Promise<void> => {
  const id = ++request
  state.value = null
  loadFailed.value = false
  try {
    const result = await getReviewWorkflow(props.slug, kind.value)
    if (id !== request) return
    if (!result.status || (result.status === 'active' && !result.workflow) ||
        (result.workflow && result.workflow.content_type !== kind.value)) {
      loadFailed.value = true
      return
    }
    state.value = result
  } catch {
    if (id === request) loadFailed.value = true
  }
}
watch([kind, () => props.slug], () => {
  editing.value = false
  error.value = ''
  void load()
}, { immediate: true, flush: 'sync' })

const addStep = (): void => {
  if (steps.value.length < 3) steps.value.push({ key: ++stepId, name: '', group: 'owner,admin' })
}
const edit = async (): Promise<void> => {
  if (!editable.value) return
  const saved = state.value?.workflow
  name.value = saved?.name ?? t('degreeTheses.defaultWorkflowName')
  steps.value = saved
    ? saved.steps.map(step => ({ key: ++stepId, name: step.name, group: groupKey(step.reviewer_roles) }))
    : [{ key: ++stepId, name: t('degreeTheses.defaultReviewStep'), group: 'owner,admin' }]
  error.value = ''
  editing.value = true
  await nextTick()
  nameInput.value?.focus()
}
const cancel = async (): Promise<void> => {
  editing.value = false
  await nextTick()
  editButton.value?.focus()
}
const saveLabel = computed(() => {
  if (saving.value) return t('degreeTheses.saving')
  return t(state.value?.status === 'active' ? 'degreeTheses.workflowUpdate' : 'degreeTheses.saveWorkflow')
})
const changed = computed(() => {
  const saved = state.value?.workflow
  return state.value?.status !== 'active' || !saved || name.value.trim() !== saved.name || saved.steps.length !== steps.value.length ||
    steps.value.some((step, i) => step.name.trim() !== saved.steps[i]?.name ||
      step.group !== groupKey(saved.steps[i]?.reviewer_roles ?? []))
})
const save = async (): Promise<void> => {
  if (saving.value || !editing.value || !editable.value || !changed.value) return
  if (!name.value.trim() || steps.value.some(step => !step.name.trim())) {
    error.value = 'degreeTheses.workflowRequired'
    return
  }
  const generation = request
  saving.value = true
  error.value = ''
  try {
    const result = await saveReviewWorkflow(props.slug, kind.value, {
      name: name.value.trim(),
      steps: steps.value.map(step => ({ name: step.name.trim(), reviewer_roles: step.group.split(',') })),
    })
    if (generation !== request) return
    if (!result.status || !result.workflow || result.workflow.content_type !== kind.value) {
      error.value = 'degreeTheses.workflowSaveFailed'
      return
    }
    state.value = result
    await cancel()
    emit('saved')
    if (result.status === 'active') Message.success(t('degreeTheses.workflowSaved'))
    else Message.warning(t('degreeTheses.workflowInactive'))
  } catch {
    if (generation === request) error.value = 'degreeTheses.workflowSaveFailed'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.workflow-panel {
  container-type: inline-size;
  margin-bottom: 18px;
  padding: 22px;
  border: 1px solid var(--scholar-border-light);
  border-radius: 12px;
  background: #fff;
  color: var(--scholar-text-primary);
  line-height: 1.55;
  overflow-wrap: anywhere;
}
header, .workflow-row, .summary, .workflow-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
header, .workflow-row { justify-content: space-between; }
header { border-bottom: 1px solid var(--scholar-border-light); padding-bottom: 14px; margin-bottom: 16px; }
h2 { margin: 0; font-size: 18px; }
p { margin: 10px 0 0; color: var(--scholar-text-secondary); font-size: 14px; }
time { font-variant-numeric: tabular-nums; }
.summary { flex: 1 1 230px; }
.status, .editing-hint strong {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  background: var(--scholar-primary-light);
  color: var(--scholar-primary);
  border-radius: 6px;
  font-weight: 600;
  font-size: 13px;
}
.status.active { background: #ecfdf3; color: #067647; }
.status.active::before { content: ''; width: 6px; height: 6px; background: currentColor; border-radius: 50%; }
.status.conflict, .editing-hint strong { color: #933700; background: #fff4e1; }
.editing-hint strong { margin-right: 6px; }
ol { padding: 0; margin: 14px 0; list-style: none; }
li, .workflow-step { display: grid; grid-template-columns: 32px minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: 10px; }
li { padding: 12px 14px; background: var(--scholar-primary-light); border-radius: 8px; font-size: 14px; }
li + li { margin-top: 6px; }
li span:last-child { color: var(--scholar-text-secondary); }
.step-number { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: #fff; color: var(--scholar-primary); font-weight: 600; }
fieldset { display: grid; min-width: 0; padding: 0; margin: 16px 0; border: none; gap: 12px; }
.workflow-name { display: grid; gap: 6px; font-size: 14px; }
.workflow-step { grid-template-columns: 32px minmax(0, 1fr) minmax(0, 1fr) auto; }
.workflow-step .step-number { background: var(--scholar-primary-light); }
.workflow-actions { justify-content: flex-end; }
.intake-note { color: #854000; margin: 0 0 14px; padding: 10px 12px; background: #fffaeb; border-radius: 8px; }
.workflow-error { color: #b42318; margin: 0 0 12px; }
button, select, input {
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  background: #fff;
  color: inherit;
  font: inherit;
  font-size: 14px;
  padding: 8px 12px;
  border: 1px solid var(--scholar-border-input);
  border-radius: 8px;
}
fieldset :is(input, select) { width: 100%; }
button, select { cursor: pointer; }
a, button { color: var(--scholar-primary); font-weight: 600; }
button:hover:enabled { background: var(--scholar-primary-light); }
button.primary-btn { color: #fff; background: var(--scholar-primary); border-color: var(--scholar-primary); }
button.primary-btn:hover:enabled { background: var(--scholar-primary); filter: brightness(.9); }
.remove-btn, .add-btn { border-color: transparent; padding: 5px 9px; justify-self: start; }
.remove-btn { color: #b42318; font-size: 20px; }
:disabled:not(fieldset) { cursor: not-allowed; opacity: .55; }
:is(button, select, input, a):focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 2px; }
.manage-link { font-size: 14px; text-decoration: none; }
.manage-link:hover { text-decoration: underline; }
@container (max-width: 610px) {
  li, .workflow-step { grid-template-columns: 28px minmax(0, 1fr) auto; gap: 6px; }
  li span:last-child { grid-column: 2; }
  .workflow-step select { grid-column: 2 / -1; }
  .workflow-step .remove-btn { grid-row: 1; }
  .remove-btn { grid-column: 3; }
  .step-number { grid-row: 1 / 3; }
}
</style>
