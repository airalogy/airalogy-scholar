<template>
  <section class="reviewer-import">
    <p>{{ t('reviewPlanning.importHint') }}</p>
    <label>{{ t('reviewPlanning.recordFile') }}
      <input type="file" accept=".json,application/json" :disabled="busy" @change="preview" />
    </label>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="record && digest">
      <strong>{{ record.name }} · {{ record.internalId }}</strong>
      <p>{{ record.unitName }} · {{ record.position }}</p>
      <p>{{ t('reviewPlanning.observed') }} {{ new Date(record.observedAt!).toLocaleString() }}</p>
      <button type="button" :disabled="busy" @click="apply">{{ t('reviewPlanning.addRecord') }}</button>
    </div>
  </section>
</template>
<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { governanceBase, governancePost, type ReviewerPlan } from '@/api/governance'

const props = defineProps<{ slug: string; plan: ReviewerPlan }>()
const emit = defineEmits<{ imported: [personId: string, nodeId: string] }>()
const { t } = useI18n()
const busy = ref(false)
const error = ref('')
const record = ref<Record<string, string> | null>(null)
const digest = ref('')
const controller = new AbortController()
onUnmounted(() => controller.abort())
const submit = async (confirm?: string): Promise<void> => {
  const result = await governancePost<{ digest: string; personId: string | null; nodeId: string | null }>(
    governanceBase(props.slug) + '/review-governance/plans/' + props.plan.id + '/record',
    { record: record.value, confirm }, controller.signal,
  )
  if (confirm && result.personId && result.nodeId) {
    digest.value = ''
    emit('imported', result.personId, result.nodeId)
  } else digest.value = result.digest
}
const preview = async (event: Event): Promise<void> => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  digest.value = ''
  error.value = ''
  record.value = null
  input.value = ''
  if (!file) return
  busy.value = true
  try {
    if (file.size > 8192) throw Error()
    const value = JSON.parse(await file.text())
    if (value.format !== 'scholar-reviewer-1' || value.status !== 'active' || value.internalId !== props.plan.internalId) throw Error()
    const fields = ['format', 'internalId', 'status', 'name', 'unitCode', 'unitName', 'position', 'observedAt']
    if (Object.keys(value).length !== fields.length || !fields.every(key => typeof value[key] === 'string')) throw Error()
    record.value = value
    await submit()
  } catch {
    error.value = t('reviewPlanning.recordConflict')
  } finally { busy.value = false }
}
const apply = async (): Promise<void> => {
  if (!digest.value || busy.value) return
  busy.value = true
  try { await submit(digest.value) }
  catch {
    digest.value = ''
    error.value = t('reviewPlanning.recordConflict')
  } finally { busy.value = false }
}
</script>
<style scoped>
.reviewer-import { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--ws-line); border-radius: 10px; margin: 10px 0; }
.reviewer-import p { font-size: 14px; line-height: 1.6; color: var(--ws-muted); }
.reviewer-import [role=alert] { color: #b42318; }
.reviewer-import button { margin-top: 10px; }
</style>
