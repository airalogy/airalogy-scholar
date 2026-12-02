<template>
  <section class="ws-card writer-card">
    <div class="ws-row">
      <h3>{{ $t('personnel.writerTitle') }}</h3>
      <span class="ws-badge writer-badge" :data-mode="mode">{{ $t(modeLabels[mode]) }}</span>
    </div>
    <p>{{ $t('personnel.writerHint') }}</p>
    <dl v-if="currentSource" class="writer-facts">
      <div><dt>{{ $t('governance.sourceName') }}</dt><dd>{{ currentSource.name }}</dd></div>
      <div v-if="state.writer.credentialId"><dt>{{ $t('personnel.writerClient') }}</dt><dd>{{ currentClient?.name ?? $t('personnel.inactiveCredential') }}</dd></div>
    </dl>
    <p v-if="mode === 'inactive'" class="writer-warning">{{ $t('personnel.replaceCredential') }}</p>
    <div v-if="needsRefresh" class="writer-feedback" role="alert">
      {{ $t('personnel.writerRefreshHint') }}
      <button type="button" :disabled="busy" @click="emit('refresh')">{{ $t('adminHome.retry') }}</button>
    </div>
    <p v-else-if="saved" role="status">{{ $t('personnel.writerSaved') }}</p>
    <details v-if="available.length || currentSource" class="ws-disclosure">
      <summary ref="summary">{{ $t('personnel.changeWriter') }}</summary>
      <form @submit.prevent="submit">
        <label>{{ $t('governance.sourceName') }}
          <select v-model="sourceId" :disabled="busy || needsRefresh" @change="credentialId = ''">
            <option value="">{{ $t('personnel.writerOff') }}</option>
            <option v-for="item in available" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
        </label>
        <label v-if="sourceId">{{ $t('personnel.writerClient') }}
          <select v-model="credentialId" :disabled="busy || needsRefresh">
            <option v-if="credentialId && !valid" :value="credentialId" disabled>{{ $t('personnel.inactiveCredential') }}</option>
            <option value="">{{ $t('personnel.manualOnly') }}</option>
            <option v-for="item in clients" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
        </label>
        <label class="writer-reason">{{ $t('governance.reason') }}<input v-model.trim="notes" required maxlength="1000" :disabled="busy || needsRefresh" /></label>
        <p class="ws-note">{{ $t('personnel.writerChangeHint') }}</p>
        <button class="ws-primary" :disabled="busy || needsRefresh || !changed || !notes || !valid">{{ $t('personnel.saveWriter') }}</button>
      </form>
      <p v-if="currentSource" class="writer-revision">{{ $t('personnel.writerRevision', { revision: state.writer.revision }) }}</p>
    </details>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DirectoryState } from '@/api/governance'
const props = defineProps<{ state: DirectoryState; busy: boolean; saved: boolean; needsRefresh: boolean }>()
const emit = defineEmits<{ refresh: []; change: [input: { sourceId: string | null; credentialId: string | null; expectedRevision: number; notes: string }] }>()
const summary = ref<HTMLElement | null>(null)
defineExpose({ focusSettings: (): void => summary.value?.focus() })
const sourceId = ref(props.state.writer.sourceId ?? '')
const credentialId = ref(props.state.writer.credentialId ?? '')
const notes = ref('')
const available = computed(() => props.state.sources.filter(item => item.enabled))
const currentSource = computed(() => props.state.sources.find(item => item.id === props.state.writer.sourceId))
const clients = computed(() => props.state.credentials.filter(c => c.directorySourceId === sourceId.value))
const currentClient = computed(() => props.state.credentials.find(c => c.id === props.state.writer.credentialId && c.directorySourceId === props.state.writer.sourceId))
const modeLabels = { off: 'personnel.writerOff', manual: 'personnel.manualOnly', automatic: 'personnel.automaticAllowed', inactive: 'personnel.automaticStopped' } as const
const mode = computed<keyof typeof modeLabels>(() => {
  if (!currentSource.value) return 'off'
  if (!props.state.writer.credentialId) return 'manual'
  return currentClient.value ? 'automatic' : 'inactive'
})
const changed = computed(() => sourceId.value !== (props.state.writer.sourceId ?? '') || credentialId.value !== (props.state.writer.credentialId ?? ''))
const valid = computed(() => !credentialId.value || clients.value.some(item => item.id === credentialId.value))
const submit = (): void => {
  if (props.busy || props.needsRefresh || !changed.value || !notes.value || !valid.value) return
  emit('change', { sourceId: sourceId.value || null, credentialId: credentialId.value || null, expectedRevision: props.state.writer.revision, notes: notes.value })
}
</script>
<style scoped>
.writer-badge[data-mode='automatic'] { background: #e8f5ef; color: #165a41; }
.writer-badge[data-mode='off'] { background: #f0f2f5; color: #475467; }
.writer-badge[data-mode='inactive'] { background: #fff1de; color: #81430b; }
.writer-card .writer-facts, .writer-card .ws-disclosure form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: 12px 20px;
}
.writer-card { container-type: inline-size; }
@container (min-width: 38rem) {
  .writer-card .writer-facts, .writer-card .ws-disclosure form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.writer-facts { padding: 12px 16px; border-radius: 8px; background: #f6f8fa; }
.writer-facts dt { font-size: 13px; }
.writer-facts dd { margin: 2px 0 0; font-weight: 600; }
.writer-card .writer-warning { color: #81430b; }
.writer-reason { grid-column: 1 / -1; }
.writer-revision { margin-top: 16px; color: var(--ws-muted); font-size: 13px; }
.writer-feedback { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
</style>
