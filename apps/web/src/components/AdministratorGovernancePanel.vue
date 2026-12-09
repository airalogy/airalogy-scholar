<template>
  <section class="administrator-panel scholar-form">
    <h2>{{ t('administrators.title') }}</h2>
    <p>{{ t('administrators.identityRule') }}</p>
    <p v-if="audit && audit.activeOwners < 2" role="status" class="warning">{{ t('administrators.ownerWarning', { count: audit.activeOwners }) }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="completed" role="status">{{ t('administrators.completed') }}</p>
    <form class="handoff-form" @submit.prevent="previewHandoff">
      <label>{{ t('administrators.departing') }}
        <select v-model="pair.fromUserId" :disabled="busy" required>
          <option value="" disabled>{{ t('administrators.choose') }}</option>
          <option v-for="member in administrators" :key="member.userId" :value="member.userId">{{ member.name }} · {{ member.internalId || member.userId }}</option>
        </select>
      </label>
      <label>{{ t('administrators.successor') }}
        <select v-model="pair.toUserId" :disabled="busy" required>
          <option value="" disabled>{{ t('administrators.choose') }}</option>
          <option v-for="member in successors" :key="member.userId" :value="member.userId">{{ member.name }} · {{ member.internalId || member.userId }}</option>
        </select>
      </label>
      <button class="primary-action" :disabled="busy || !pair.fromUserId || !pair.toUserId">{{ t('administrators.preview') }}</button>
    </form>
    <div v-if="preview" class="handoff-preview">
      <h3>{{ preview.from.user.name }} → {{ preview.to.user.name }}</h3>
      <p>{{ t('administrators.checklist', { labs: preview.labs.length, grants: preview.grants.length, tasks: preview.tasks.length, invitations: preview.invitations.length, credentials: preview.credentials.length }) }}</p>
      <p class="warning">{{ t('administrators.taskWarning') }}</p>
      <ul v-if="preview.tasks.length">
        <li v-for="task in preview.tasks" :key="task.id"><router-link :to="`/reviews/cases/${task.step.caseId}`">{{ task.kind }} · {{ task.id }}</router-link></li>
      </ul>
      <form @submit.prevent="complete">
        <label>{{ t('administrators.reason') }}<textarea v-model="reason" required minlength="3" maxlength="1000" :disabled="busy" /></label>
        <label class="acknowledgement"><input v-model="acknowledged" type="checkbox" :disabled="busy">{{ t('administrators.acknowledge') }}</label>
        <button :disabled="busy || !acknowledged || reason.trim().length < 3">{{ t('administrators.confirm') }}</button>
      </form>
    </div>
    <header class="audit-heading"><h3>{{ t('administrators.audit') }}</h3>
    <button :disabled="busy" type="button" @click="refresh">{{ t('administrators.refresh') }}</button>
    </header>
    <div class="audit-list">
      <article v-for="event in audit?.items ?? []" :key="event.id">
        <div class="audit-heading"><strong>{{ sourceLabel(event.source) }}</strong><time :datetime="event.createdAt">{{ new Date(event.createdAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) }}</time></div>
        <p>{{ t('memberDesk.actor') }}：{{ event.source === 'database' && !event.actorUserId && event.actorLabel === 'Unattributed database operation' ? t('memberDesk.unknownActor') : event.actorLabel }}</p>
        <p>{{ event.reason === 'No application context recorded' ? t('memberDesk.unknownReason') : event.reason }}</p>
        <details><summary>{{ t('memberDesk.auditDetail') }}</summary>
          <p>{{ event.entity }} · {{ event.entityId }}</p>
          <p>{{ event.createdAt }} · {{ event.actorLabel }} · {{ event.source }}</p>
          <p>{{ event.reason }}</p>
          <p>{{ t('administrators.before') }}</p><pre>{{ JSON.stringify(event.before, null, 2) }}</pre>
          <p>{{ t('administrators.after') }}</p><pre>{{ JSON.stringify(event.after, null, 2) }}</pre>
        </details>
      </article>
    </div>
    <p v-if="audit?.items.length === 0">{{ t('administrators.empty') }}</p>
    <nav :aria-label="t('administrators.audit')">
      <button :disabled="busy || offset === 0" @click="page(-50)">{{ t('administrators.previous') }}</button>
      <span>{{ audit?.items.length ? offset + 1 : 0 }}–{{ offset + (audit?.items.length ?? 0) }}</span>
      <button :disabled="busy || audit?.items.length !== 50" @click="page(50)">{{ t('administrators.next') }}</button>
    </nav>
    <p>{{ t('administrators.recovery') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { InstitutionMembershipItem } from '@/api/institutions'
import { completeAdministratorHandoff, loadAdministratorAudit, previewAdministratorHandoff, type AdministratorAudit, type HandoffPreview } from '@/api/administrators'

const props = defineProps<{ slug: string; memberships: InstitutionMembershipItem[] }>()
const emit = defineEmits<{ completed: [] }>()
const { t, locale } = useI18n()
const sourceKeys: Record<string, string> = {
  database: 'database', membership: 'membership', credential_create: 'credentialCreate',
  credential_rotate: 'credentialRotate', credential_revoke: 'credentialRevoke',
}
const sourceLabel = (source: string): string => Object.prototype.hasOwnProperty.call(sourceKeys, source) ? t('memberDesk.' + sourceKeys[source]) : source
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())
const pair = reactive({ fromUserId: '', toUserId: '' })
const audit = ref<AdministratorAudit | null>(null)
const preview = ref<HandoffPreview | null>(null)
const reason = ref('')
const acknowledged = ref(false)
const error = ref('')
const completed = ref(false)
const busy = ref(false)
const offset = ref(0)
const administrators = computed(() => props.memberships.filter((member) => member.role !== 'member'))
const successors = computed(() => props.memberships.filter((member) => member.userId !== pair.fromUserId && member.institutionPersonId))
watch(pair, () => { preview.value = null; acknowledged.value = false })
const run = async (operation: () => Promise<void>): Promise<void> => {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await operation() } catch (cause) {
    if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : t('administrators.failed')
  } finally { busy.value = false }
}
const refresh = async (): Promise<void> => run(async () => {
  audit.value = await loadAdministratorAudit(props.slug, offset.value, controller.signal)
})
const page = async (delta: number): Promise<void> => {
  const nextOffset = Math.max(0, offset.value + delta)
  await run(async () => {
    const result = await loadAdministratorAudit(props.slug, nextOffset, controller.signal)
    audit.value = result
    offset.value = nextOffset
  })
}
const previewHandoff = async (): Promise<void> => run(async () => {
  preview.value = null
  acknowledged.value = false
  completed.value = false
  preview.value = await previewAdministratorHandoff(props.slug, { ...pair }, controller.signal)
})
const complete = async (): Promise<void> => {
  if (!preview.value || !acknowledged.value || reason.value.trim().length < 3) return
  const input = { ...pair, digest: preview.value.digest, reason: reason.value.trim(), acknowledgeOutstanding: acknowledged.value }
  await run(async () => {
    // Discard the preview on any result: a network timeout may already have committed.
    preview.value = null
    await completeAdministratorHandoff(props.slug, input, controller.signal)
    completed.value = true
    emit('completed')
    await refreshAuditAfterHandoff()
  })
}
const refreshAuditAfterHandoff = async (): Promise<void> => {
  offset.value = 0
  audit.value = await loadAdministratorAudit(props.slug, 0, controller.signal)
}
watch(() => props.slug, () => {
  pair.fromUserId = ''
  pair.toUserId = ''
  offset.value = 0
  audit.value = null
  void refresh()
}, { immediate: true })
</script>

<style scoped>
.administrator-panel { margin: 24px 0; padding: 24px; border: 1px solid var(--color-border-2); border-radius: 12px; background: var(--color-bg-2); }
.handoff-form, .handoff-preview form { display: grid; gap: 12px; margin: 16px 0; }
label { display: grid; gap: 6px; }
h2 { font-size: 18px; } h3 { font-size: 16px; }
.administrator-panel > p, .audit-list { margin-block: 8px; }
.handoff-form { grid-template-columns: repeat(auto-fit, minmax(min(100%, 215px), 1fr)); align-items: end; }
.handoff-form > button { grid-column: 1 / -1; }
@media (max-width: 600px) { .administrator-panel { padding: 16px; } }
nav { flex-wrap: wrap; }
textarea { min-height: 72px; }
button { cursor: pointer; }
button:disabled { cursor: default; opacity: 0.5; }
.acknowledgement { display: flex; align-items: flex-start; }
.warning { color: var(--color-text-1); background: var(--color-warning-light-1); border-inline-start: 3px solid rgb(var(--warning-6)); padding: 10px 14px; border-radius: 6px; }
.audit-heading { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 6px 14px; }
header.audit-heading { margin-top: 28px; border-top: 1px solid var(--color-border-2); padding-top: 18px; }
.audit-heading h3 { margin: 0; }
.audit-list article { padding: 14px 0; overflow-wrap: anywhere; }
.audit-list p { margin: 4px 0; color: var(--color-text-2); }
.audit-list time, .audit-list details { font-size: 13px; color: var(--color-text-2); }
.audit-list summary { cursor: pointer; color: rgb(var(--primary-7)); }
.handoff-form label, .handoff-form select { min-width: 0; max-width: 100%; }
.handoff-preview, article { padding: 12px; border-bottom: 1px solid var(--color-border-2); }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
nav { display: flex; gap: 12px; align-items: center; margin-top: 16px; }
</style>
