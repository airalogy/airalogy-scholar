<template>
  <div class="mail-panel" :aria-busy="busy">
    <p v-if="feedback" :role="error ? 'alert' : 'status'" class="mail-feedback" :class="{ 'is-error': error }">
      {{ t('reviewMail.' + feedback) }}
      <button v-if="!state || feedback === 'conflict'" :disabled="busy" @click="refresh">{{ t('reviewMail.reload') }}</button>
    </p>
    <template v-if="state">
      <section class="ws-card">
        <header class="ws-row">
          <div class="ws-actions">
            <h3>{{ t('reviewMail.server') }}</h3>
            <span class="ws-badge" :class="{ 'is-live': active }">{{ t('reviewMail.' + status) }}</span>
          </div>
          <button v-if="!editing && state.ready" :disabled="busy" @click="editing = true">
            {{ t(saved ? 'reviewMail.edit' : 'reviewMail.setup') }}
          </button>
        </header>
        <p v-if="!state.ready" class="ws-note">{{ t('reviewMail.prerequisites') }}</p>
        <p v-else-if="saved && !state.usable" class="ws-note">{{ t('reviewMail.retest') }}</p>
        <p v-else-if="!saved" class="ws-muted">{{ t('reviewMail.first') }}</p>
        <div v-if="saved && !editing" class="account">
          <div><small>{{ t('reviewMail.sender') }}</small><strong>{{ saved.sender }}</strong></div>
          <div><small>{{ t('reviewMail.host') }}</small>{{ saved.host }} · {{ saved.port }} {{ saved.port === 465 ? 'TLS' : 'STARTTLS' }}</div>
          <div><small>{{ t('reviewMail.testedAt') }}</small>{{ new Date(saved.testedAt).toLocaleString(locale) }}</div>
        </div>
        <form v-if="editing && state.ready" class="server-fields" autocomplete="off" @submit.prevent="test">
          <label>{{ t('reviewMail.host') }}
            <select v-model="account.host" required :disabled="busy">
              <option v-for="host in state.hosts" :key="host" :value="host">{{ host }}</option>
            </select>
          </label>
          <label>{{ t('reviewMail.port') }}
            <select v-model.number="account.port" :disabled="busy">
              <option :value="465">465 · TLS</option><option :value="587">587 · STARTTLS</option>
            </select>
          </label>
          <label>{{ t('reviewMail.sender') }}<input v-model.trim="account.sender" type="email" maxlength="254" required :disabled="busy" /></label>
          <label>{{ t('reviewMail.username') }}<input v-model.trim="account.username" maxlength="254" required :disabled="busy" autocomplete="off" /></label>
          <label class="wide">{{ t('reviewMail.password') }}
            <input v-model="password" type="password" autocomplete="new-password" maxlength="1024" :required="!canReuse" :disabled="busy" :placeholder="canReuse ? t('reviewMail.reuse') : ''" />
          </label>
          <p class="ws-note">{{ t('reviewMail.testHint') }} {{ active ? t('reviewMail.pauseHint') : '' }}</p>
          <div class="ws-actions">
            <button class="ws-primary" :disabled="busy">{{ t(busy ? 'reviewMail.testing' : 'reviewMail.test') }}</button>
            <button type="button" :disabled="busy" @click="reset">{{ t('reviewMail.cancel') }}</button>
          </div>
        </form>
      </section>
      <section v-if="!editing" class="ws-card">
        <h3>{{ t('reviewMail.events') }}</h3>
        <p>{{ t('reviewMail.scope') }}</p>
        <label v-for="kind in kinds" :key="kind" class="mail-option">
          <input v-model="choices[kind]" type="checkbox" :disabled="busy || !state.usable" />
          <span>{{ t('reviewMail.' + kind) }}<small>{{ t('reviewMail.' + kind + 'Hint') }}</small></span>
        </label>
        <div v-if="saved" class="ws-actions">
          <button v-if="state.usable" class="ws-primary" :disabled="busy || !chosen || (active && !changed)" @click="setEnabled(true)">
            {{ t(active ? 'reviewMail.save' : 'reviewMail.enable') }}
          </button>
          <button v-if="saved.enabled" :disabled="busy" @click="setEnabled(false)">{{ t('reviewMail.pause') }}</button>
          <button v-else :disabled="busy" @click="confirmClear = true">{{ t('reviewMail.clear') }}</button>
        </div>
        <div v-if="confirmClear" class="ws-note">
          <p>{{ t('reviewMail.confirm') }}</p>
          <div class="ws-actions">
            <button :disabled="busy" @click="mutate('clear', {}, 'cleared')">{{ t('reviewMail.remove') }}</button>
            <button :disabled="busy" @click="confirmClear = false">{{ t('reviewMail.cancel') }}</button>
          </div>
        </div>
      </section>
      <section v-if="saved && !editing" class="ws-card">
        <header class="ws-row">
          <h3>{{ t('reviewMail.delivery') }}</h3>
          <button :disabled="busy" @click="refresh">{{ t('reviewMail.reload') }}</button>
        </header>
        <div class="mail-totals">
          <div v-for="key in ['pending', 'sending', 'sent', 'skipped', 'failed']" :key="key">
            <small>{{ t('reviewMail.' + key) }}</small>
            <strong :class="{ warn: key === 'failed' && state.counts.failed }">{{ state.counts[key] ?? 0 }}</strong>
          </div>
        </div>
        <p class="ws-muted">{{ t('reviewMail.stats') }}</p>
      </section>
    </template>
    <p v-else-if="busy" role="status">{{ t('reviewMail.loading') }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { governanceBase, governancePost, loadReviewMail, type ReviewMailState } from '@/api/governance'

const props = defineProps<{ slug: string }>()
const { t, locale } = useI18n()
const controller = new AbortController()
const state = ref<ReviewMailState>()
const saved = computed(() => state.value?.settings)
const busy = ref(false)
const feedback = ref('')
const error = ref(false)
const editing = ref(false)
const confirmClear = ref(false)
const password = ref('')
const kinds = ['tasks', 'copies', 'reminders'] as const
const choices = reactive({ tasks: true, copies: false, reminders: false })
const account = reactive({ host: '', port: 465, username: '', sender: '' })
const active = computed(() => saved.value?.enabled && state.value?.usable)
const chosen = computed(() => kinds.some(key => choices[key]))
const changed = computed(() => kinds.some(key => choices[key] !== saved.value?.[key]))
const status = computed(() => {
  if (!state.value?.ready) return 'unavailable'
  if (!saved.value) return 'unconfigured'
  if (!state.value.usable) return 'invalid'
  return active.value ? 'live' : 'paused'
})
const canReuse = computed(() => state.value?.usable && saved.value &&
  (['host', 'port', 'username', 'sender'] as const).every(key => account[key] === saved.value?.[key]))
const reset = (): void => {
  editing.value = false
  confirmClear.value = false
  password.value = ''
  const row = saved.value
  const hosts = state.value?.hosts ?? []
  account.host = row && hosts.includes(row.host) ? row.host : hosts[0] ?? ''
  account.port = row?.port ?? 465
  account.username = row?.username ?? ''
  account.sender = row?.sender ?? ''
  if (row) for (const key of kinds) choices[key] = row[key]
}
const refresh = async (): Promise<void> => {
  busy.value = true
  error.value = false
  feedback.value = ''
  try {
    state.value = await loadReviewMail(props.slug, controller.signal)
    reset()
  } catch {
    state.value = undefined
    feedback.value = 'loadError'
    error.value = true
  } finally {
    busy.value = false
  }
}
const mutate = async (path: string, fields: object, success: string): Promise<void> => {
  if (busy.value) return
  busy.value = true
  feedback.value = ''
  try {
    await governancePost(governanceBase(props.slug) + '/review-mail/' + path, {
      ...fields, revision: saved.value?.revision ?? null,
    }, controller.signal)
    await refresh()
    if (!error.value) feedback.value = success
  } catch (e) {
    error.value = true
    const status = (e as { response?: { status?: number } })?.response?.status
    feedback.value = status === 409 ? 'conflict' : status === 429 ? 'wait' : path === 'test' ? 'testError' : 'saveError'
  } finally {
    busy.value = false
    password.value = ''
  }
}
const test = async (): Promise<void> => mutate('test', { ...account, password: password.value }, 'tested')
const setEnabled = async (enabled: boolean): Promise<void> => {
  const row = saved.value
  if (!row) return
  const preferences = enabled ? choices : { tasks: row.tasks, copies: row.copies, reminders: row.reminders }
  await mutate('settings', { ...preferences, enabled }, enabled ? 'updated' : 'stopped')
}
onMounted(refresh)
onBeforeUnmount(() => {
  controller.abort()
  password.value = ''
})
</script>
<style scoped>
.mail-panel { display: grid; gap: 18px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.mail-panel small { display: block; color: var(--ws-muted); font-weight: 400; font-size: 13px; }
.account, .mail-totals { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(210px, 100%), 1fr)); }
.mail-totals { grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); }
.mail-totals strong { font-size: 21px; font-variant-numeric: tabular-nums; }
.ws-card label.mail-option { gap: 12px; align-items: flex-start; padding-top: 12px; border-top: 1px solid var(--ws-line); cursor: pointer; }
.mail-option input { margin-top: 4px; }
.mail-option span { font-weight: 600; }
.wide { grid-column: 1/-1; }
.mail-feedback { background: var(--ws-soft); padding: 14px 18px; border-radius: 10px; }
.mail-feedback.is-error { background: #fff3ef; }
.is-error, .warn { color: #a03616; }
.is-live { color: #136349; background: #e6f5ed; }
.ws-card form.server-fields { grid-template-columns: repeat(2,minmax(0,1fr)); }
@media(max-width: 760px) {
  .ws-card form.server-fields { grid-template-columns: minmax(0,1fr); }
}
</style>
