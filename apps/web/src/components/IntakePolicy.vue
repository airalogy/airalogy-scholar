<template>
  <details class="policy" @toggle="toggle">
    <summary>{{ t('intake.settings') }} · {{ t('intake.' + kind) }}</summary>
    <p v-if="failed" role="alert">{{ t('intake.failed') }} <a-button type="text" @click="load">{{ t('intake.refresh') }}</a-button></p>
    <p v-else-if="!state">{{ t('common.loading') }}</p>
    <form v-else @submit.prevent="save">
      <p>{{ t('intake.current') }} · {{ state.policy ? t('intake.mode.' + state.policy.mode) : t('intake.default.' + kind) }}</p>
      <p v-if="state.policy">{{ state.policy.reason }}</p>
      <p v-if="kind === 'degree_thesis'">{{ t('intake.endpoint') }}</p>
      <p v-if="state.requiresReview" role="status">{{ t('intake.review_required') }}</p>
      <label>
        {{ t('intake.action') }}
        <select v-model="mode" :disabled="busy" @change="resetScope">
          <option v-for="option in modes" :key="option" :value="option" :disabled="state.requiresReview && ['publish', 'collect'].includes(option)">
            {{ t('intake.mode.' + option) }}
          </option>
        </select>
      </label>
      <template v-if="mode === 'publish'">
        <label v-if="kind === 'degree_thesis'">
          {{ t('degreeTheses.visibilityLabel') }}
          <select v-model="audience" :disabled="busy" @change="confirmed = false">
            <option value="institution">{{ t('intake.institution') }}</option>
            <option value="public">{{ t('intake.public') }}</option>
          </select>
        </label>
        <label v-if="kind === 'degree_thesis'" class="check">
          <input v-model="fulltext" type="checkbox" :disabled="busy" @change="confirmed = false" />
          {{ t('intake.grantedFile') }}
        </label>
        <p>{{ t('intake.' + (kind === 'paper' ? 'metadataOnly' : 'grantHint')) }}</p>
        <label class="check warning">
          <input v-model="confirmed" type="checkbox" :disabled="busy" />
          {{ t('intake.confirm', { audience: t('intake.' + audience), file: t('intake.' + (fulltext ? 'follow' : 'closed')) }) }}
        </label>
      </template>
      <label>{{ t('intake.reason') }}<input v-model.trim="reason" :disabled="busy" required minlength="3" maxlength="1000" /></label>
      <div class="actions">
        <a-button html-type="submit" type="primary" :loading="busy" :disabled="!valid">{{ t('intake.save') }}</a-button>
        <small>{{ t('intake.forward') }}</small>
      </div>
    </form>
  </details>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Message } from '@arco-design/web-vue'
import { apiClient } from '@/api/client'

const props = defineProps<{ credentialId: string; kind: 'paper' | 'degree_thesis' }>()
const { t } = useI18n()
const modes = ['draft', 'review', 'collect', 'publish'] as const
type Mode = typeof modes[number]
interface Policy {
  mode: Mode
  revision: number
  metadata: string
  fulltext: string
  reason: string
}
interface State { requiresReview: boolean; policy: Policy | null }
const url = '/v1/institutions/intake/policies/' + props.credentialId + '/' + props.kind
const state = ref<State | null>(null)
const failed = ref(false)
const busy = ref(false)
const mode = ref<Mode>('draft')
const audience = ref('institution')
const fulltext = ref(false)
const confirmed = ref(false)
const reason = ref('')
const valid = computed(() => reason.value.length >= 3 && (mode.value !== 'publish' || confirmed.value) &&
  !(state.value?.requiresReview && ['publish', 'collect'].includes(mode.value)))
const resetScope = (): void => {
  audience.value = props.kind === 'paper' ? 'public' : 'institution'
  fulltext.value = confirmed.value = false
}
const load = async (): Promise<void> => {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    const { data } = await apiClient.get<{ data: State }>(url)
    state.value = data.data
    const saved = state.value.policy
    mode.value = saved?.mode ?? 'draft'
    resetScope()
    if (saved?.mode === 'publish') {
      audience.value = saved.metadata
      fulltext.value = saved.fulltext !== 'restricted'
    }
    reason.value = ''
  } catch { failed.value = true } finally { busy.value = false }
}
const toggle = (event: Event): void => {
  if ((event.target as HTMLDetailsElement).open) void load()
}
const save = async (): Promise<void> => {
  if (!state.value || busy.value || !valid.value) return
  busy.value = true
  try {
    const publish = mode.value === 'publish'
    const { data } = await apiClient.put<{ data: State }>(url, {
      revision: state.value.policy?.revision ?? 0, mode: mode.value, reason: reason.value,
      metadata: publish ? audience.value : 'restricted',
      fulltext: publish && fulltext.value ? audience.value : 'restricted', confirmRelease: publish && confirmed.value,
    })
    state.value = data.data
    confirmed.value = false
    reason.value = ''
    Message.success(t('intake.saved'))
  } catch { failed.value = true } finally { busy.value = false }
}
</script>

<style scoped>
.policy { margin-top: 12px; font-size: 14px; }
summary { color: var(--scholar-primary); cursor: pointer; font-weight: 600; padding: 5px 0; }
form { display: grid; gap: 12px; margin-top: 8px; padding: 16px; border: 1px solid var(--scholar-divider); border-radius: 12px; background: var(--color-bg-2, white); }
label { display: grid; min-width: 0; gap: 6px; font-weight: 500; }
p, small { color: var(--scholar-text-2); margin: 0; }
select, input:not([type=checkbox]) { min-width: 0; width: 100%; padding: 8px; font: inherit; color: inherit; border: 1px solid var(--scholar-divider); background: transparent; border-radius: 7px; }
.check { grid-template-columns: auto 1fr; align-items: baseline; }
.warning { padding: 10px; color: var(--color-text-1); background: var(--color-warning-light-1); border-radius: 8px; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
</style>
