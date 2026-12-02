<template>
  <section v-if="control" class="ws-section">
    <h4>{{ t('connectors.healthSchedule') }}</h4>
    <p class="ws-note">
      {{ t(control.enabled ? 'connectors.controlOn' : 'connectors.controlOff') }}
    </p>
    <p v-if="control.enabled">
      {{ t('connectors.planInterval', { minutes: control.intervalMinutes }) }} ·
      {{ t('connectors.next') }}: {{ displayDate(control.nextCheckAt) }}
    </p>
    <p v-if="control.requestedAt">{{ t('connectors.queued') }}</p>
    <p v-if="control.dispatchedAt">
      {{ t('connectors.dispatched') }}: {{ displayDate(control.dispatchedAt) }}
    </p>
    <template v-if="control.canManage">
      <div v-if="control.enabled && card.policy?.managedHealthChecks" class="ws-actions">
        <button
          type="button"
          :disabled="busy || !!control.requestedAt"
          @click="send({ action: 'check' })"
        >
          {{ t('connectors.checkNow') }}
        </button>
      </div>
      <details class="ws-disclosure">
        <summary>{{ t('connectors.manage') }}</summary>
        <form
          v-if="control.enabled && card.policy?.managedHealthChecks"
          @submit.prevent="saveSchedule"
        >
          <label
            >{{ t('connectors.minutes')
            }}<input v-model.number="minutes" type="number" min="5" max="10080" step="1" required
          /></label>
          <label
            >{{ t('connectors.nextLocal') }}<input v-model="next" type="datetime-local" required
          /></label>
          <button :disabled="busy" type="submit">{{ t('connectors.savePlan') }}</button>
        </form>
        <button
          v-if="control.enabled || card.policy?.managedHealthChecks"
          type="button"
          :disabled="busy"
          @click="send({ action: control.enabled ? 'disable' : 'enable' })"
        >
          {{ t(control.enabled ? 'connectors.disableChecks' : 'connectors.enableChecks') }}
        </button>
      </details>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
  </section>
</template>
<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { controlChecks, type Connector, type CheckCommand } from '@/api/connectors'
const props = defineProps<{ card: Connector; slug: string }>()
const emit = defineEmits<{ changed: [] }>()
const { t, locale } = useI18n()
const control = computed(() => props.card.control)
const minutes = ref(60),
  next = ref(''),
  busy = ref(false),
  notice = ref(''),
  error = ref('')
const life = new AbortController()
onUnmounted(() => life.abort())
watch(
  control,
  (c) => {
    if (!c) return
    minutes.value = c.intervalMinutes
    const at = c.nextCheckAt && new Date(c.nextCheckAt)
    next.value = at ? new Date(+at - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
  },
  { immediate: true },
)
const displayDate = (s: string | null): string =>
  s ? new Date(s).toLocaleString(locale.value) : '—'
const send = async (cmd: CheckCommand): Promise<void> => {
  if (busy.value || !control.value?.canManage) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await controlChecks(props.slug, props.card.id, cmd, life.signal)
    notice.value = t(cmd.action === 'check' ? 'connectors.queued' : 'connectors.saved')
    emit('changed')
  } catch {
    if (!life.signal.aborted) error.value = t('connectors.controlError')
  } finally {
    busy.value = false
  }
}
const saveSchedule = async (): Promise<void> => {
  const date = new Date(next.value)
  if (
    !Number.isInteger(minutes.value) ||
    minutes.value < 5 ||
    minutes.value > 10080 ||
    !(+date > Date.now()) ||
    +date > Date.now() + 366 * 86400000
  ) {
    error.value = t('connectors.invalidPlan')
    return
  }
  await send({
    action: 'schedule',
    intervalMinutes: minutes.value,
    nextCheckAt: date.toISOString(),
  })
}
</script>
