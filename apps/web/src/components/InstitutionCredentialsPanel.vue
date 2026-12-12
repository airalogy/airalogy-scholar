<template>
  <section id="system-credentials" class="admin-panel credential-panel" :aria-labelledby="uid + '-title'">
    <header class="section-head">
      <div>
        <h2 :id="uid + '-title'">{{ $t('adminInstitutionContent.credentialsTitle') }}</h2>
        <p>{{ $t('adminInstitutionContent.credentialsSubtitle') }}</p>
      </div>
      <span v-if="ready" class="quota">{{ ui('activeCount', { count: activeCount }) }}</span>
    </header>

    <section v-if="secret" ref="secretPanel" tabindex="-1" class="secret-panel" :aria-labelledby="uid + '-secret'">
      <h3 :id="uid + '-secret'">{{ ui('secretTitle', { name: secret.credential.name }) }}</h3>
      <p>{{ $t('adminInstitutionContent.secretOneTimeWarning') }} {{ ui('secretHelp') }}</p>
      <div class="secret-row">
        <span>client_id</span><code>{{ secret.credential.clientId }}</code>
        <a-button size="small" :aria-label="ui('copyId')" @click="copyText(secret.credential.clientId)">{{ $t('common.copy') }}</a-button>
      </div>
      <div class="secret-row">
        <span>client_secret</span><code>{{ visible ? secret.clientSecret : '••••••••••••' }}</code>
        <div class="inline-actions">
          <a-button size="small" :aria-pressed="visible" @click="visible = !visible">{{ ui(visible ? 'hide' : 'show') }}</a-button>
          <a-button size="small" :aria-label="ui('copySecret')" @click="copyText(secret.clientSecret)">{{ $t('common.copy') }}</a-button>
        </div>
      </div>
      <a-button @click="dismissSecret">{{ $t('adminInstitutionContent.secretSaved') }}</a-button>
    </section>

    <aside v-if="showNext && !secret" ref="nextPanel" class="initial-prompt" tabindex="-1">
      <h3>{{ t('initialImport.question') }}</h3><p>{{ t('initialImport.saved') }}</p>
      <div class="inline-actions"><a :href="governancePath(institution.slug, true)">{{ t('initialImport.start') }}</a>
        <a-button @click="skipNext">{{ t('initialImport.later') }}</a-button></div>
    </aside>
    <InstitutionCredentialForm v-if="ready" ref="createForm" :institution="institution" :credentials="credentials"
      :creating="busy === 'create'" :locked="Boolean(secret)" :limited="activeCount >= 10"
      :reset="reset" @submit="createCredential" />

    <section class="existing" :aria-labelledby="uid + '-existing'">
      <h3 :id="uid + '-existing'">{{ ui('listTitle') }}</h3>
      <p v-if="loading" role="status" class="state">{{ $t('common.loading') }}</p>
      <div v-else-if="failed" class="state" role="alert">
        {{ ui('loadFailed') }} <a-button size="small" @click="loadCredentials">{{ ui('retry') }}</a-button>
      </div>
      <ul v-else-if="credentials.length" class="credential-list">
        <li v-for="credential in credentials" :key="credential.id" class="credential-card">
          <div class="credential-main">
            <div class="title-row">
              <strong>{{ credential.name }}</strong>
              <span class="status-badge" :class="'status-' + credential.status">{{ $t('adminInstitutionContent.credentialStatuses.' + credential.status) }}</span>
            </div>
            <p class="scopes">{{ credential.scopes.map(scopeLabel).join(' · ') }}</p>
            <div class="id-row">
              <span>client_id</span><code>{{ credential.clientId }}</code>
              <a-button type="text" size="mini" :aria-label="ui('copyId')" @click="copyText(credential.clientId)">{{ $t('common.copy') }}</a-button>
            </div>
            <p>{{ $t('adminInstitutionContent.credentialExpiresAt', { date: date(credential.expiresAt) }) }}</p>
            <p>{{ credential.lastUsedAt ? $t('adminInstitutionContent.credentialLastUsed', {
              date: date(credential.lastUsedAt), ip: credential.lastUsedIp || '—',
            }) : $t('adminInstitutionContent.credentialNeverUsed') }}</p>
            <template v-if="credential.status === 'active'">
              <IntakePolicy v-if="credential.scopes.includes('theses:import')" :credential-id="credential.id" kind="degree_thesis" />
              <IntakePolicy v-if="credential.scopes.includes('papers:import')" :credential-id="credential.id" kind="paper" />
            </template>
          </div>
          <div v-if="credential.status !== 'revoked'" class="inline-actions">
            <a-button type="outline" size="small" :disabled="Boolean(busy || secret)" @click="openRotation(credential)">
              {{ $t('adminInstitutionContent.rotateCredential') }}
            </a-button>
            <a-popconfirm :content="$t('adminInstitutionContent.revokeCredentialConfirm')" @ok="revokeCredential(credential)">
              <a-button status="danger" type="text" size="small" :disabled="Boolean(busy || secret)">
                {{ $t('adminInstitutionContent.revokeCredential') }}
              </a-button>
            </a-popconfirm>
          </div>
        </li>
      </ul>
      <div v-else class="state empty">
        <strong>{{ $t('adminInstitutionContent.noCredentials') }}</strong>
        <p>{{ ui('emptyHelp') }}</p>
      </div>
    </section>

    <a-modal v-if="rotation" :visible="true" :title="ui('rotateTitle', { name: rotation.name })"
      :ok-text="$t('adminInstitutionContent.rotateCredential')" :ok-loading="busy === 'rotate'"
      :ok-button-props="{ disabled: !validRotationDays }" :on-before-ok="rotateCredential"
      :mask-closable="!busy" :esc-to-close="!busy" :closable="!busy" :cancel-button-props="{ disabled: Boolean(busy) }"
      @cancel="rotation = null">
      <p>{{ $t('adminInstitutionContent.rotateCredentialConfirm') }}</p>
      <label class="rotate-label" :for="uid + '-rotation'">{{ ui('rotateDays') }}</label>
      <a-input-number v-model="rotationDays" model-event="input" :input-attrs="{ id: uid + '-rotation' }" :min="1" :max="365" />
    </a-modal>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId } from 'vue'
import { Message } from '@arco-design/web-vue'
import { useI18n } from 'vue-i18n'
import InstitutionCredentialForm from './InstitutionCredentialForm.vue'
import IntakePolicy from './IntakePolicy.vue'
import {
  createInstitutionApiCredential, listInstitutionApiCredentials, revokeInstitutionApiCredential,
  rotateInstitutionApiCredential, type InstitutionApiCredential, type InstitutionApiCredentialScope,
  type InstitutionDetailResponse,
} from '@/api/institutions'

import { governancePath } from '@/utils/governanceAccess'
const showNext = ref(false)
const nextPanel = ref<HTMLElement | null>(null)
const skipNext = async (): Promise<void> => { showNext.value = false; await nextTick(); createForm.value?.focusName() }
type Issued = Awaited<ReturnType<typeof createInstitutionApiCredential>>
const props = defineProps<{ institution: InstitutionDetailResponse }>()
const uid = useId()
const { t, locale } = useI18n()
const ui = (key: string, args: Record<string, string | number> = {}): string => t('adminInstitutionContent.credentialSetup.' + key, args)
const credentials = ref<InstitutionApiCredential[]>([])
const activeCount = computed(() => credentials.value.filter(c => c.status === 'active').length)
const loading = ref(true)
const failed = ref(false)
const ready = computed(() => !loading.value && !failed.value)
const secret = ref<Issued | null>(null)
const secretPanel = ref<HTMLElement | null>(null)
const createForm = ref<InstanceType<typeof InstitutionCredentialForm> | null>(null)
const visible = ref(false)
const reset = ref(0)
const busy = ref<'' | 'create' | 'rotate' | 'revoke'>('')
const rotation = ref<InstitutionApiCredential | null>(null)
const rotationDays = ref(90)
const validRotationDays = computed(() => Number.isInteger(rotationDays.value) && rotationDays.value >= 1 && rotationDays.value <= 365)
const date = (value: string): string => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
const scopeKeys: Record<InstitutionApiCredentialScope, string> = {
  'theses:import': 'initialImport.thesisCredential',
  'directory:sync': 'governance.directorySync',
  'integrations:report': 'connectors.purpose',
  'claims:suggest': 'adminInstitutionContent.credentialScopeDescriptions.claimSuggest',
  'papers:import': 'adminInstitutionContent.credentialScopeDescriptions.papersImport',
  'scholars:import': 'adminInstitutionContent.credentialScopeDescriptions.scholarsImport',
  'imports:read': 'adminInstitutionContent.credentialScopeDescriptions.importsRead',
}
const scopeLabel = (scope: InstitutionApiCredentialScope): string => scopeKeys[scope] ? t(scopeKeys[scope]) : scope
const loadCredentials = async (): Promise<void> => {
  loading.value = true
  failed.value = false
  try {
    credentials.value = await listInstitutionApiCredentials(props.institution.slug)
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
onMounted(loadCredentials)

const present = async (result: Issued): Promise<void> => {
  visible.value = false
  secret.value = result
  await nextTick()
  secretPanel.value?.focus()
}
const dismissSecret = async (): Promise<void> => {
  secret.value = null
  visible.value = false
  await nextTick()
  if (showNext.value) nextPanel.value?.focus()
  else createForm.value?.focusName()
}
const createCredential = async (payload: Parameters<typeof createInstitutionApiCredential>[1]): Promise<void> => {
  if (busy.value || secret.value) return
  busy.value = 'create'
  try {
    const result = await createInstitutionApiCredential(props.institution.slug, payload)
    credentials.value = [result.credential, ...credentials.value]
    showNext.value = payload.scopes.some(s => ['directory:sync','theses:import','integrations:report'].includes(s))
    reset.value++
    await present(result)
    Message.success(t('adminInstitutionContent.credentialCreated'))
  } catch {
    Message.error(t('adminInstitutionContent.credentialCreateFailed'))
  } finally {
    busy.value = ''
  }
}
const openRotation = (credential: InstitutionApiCredential): void => {
  rotation.value = credential
  rotationDays.value = 90
}
const rotateCredential = async (): Promise<boolean> => {
  if (!rotation.value || !validRotationDays.value || busy.value || secret.value) return false
  busy.value = 'rotate'
  try {
    const result = await rotateInstitutionApiCredential(props.institution.slug, rotation.value.id, rotationDays.value)
    credentials.value = credentials.value.map(c => c.id === result.credential.id ? result.credential : c)
    rotation.value = null
    showNext.value = false
    await present(result)
    Message.success(t('adminInstitutionContent.credentialRotated'))
    return true
  } catch {
    Message.error(t('adminInstitutionContent.credentialRotateFailed'))
    return false
  } finally {
    busy.value = ''
  }
}
const revokeCredential = async (credential: InstitutionApiCredential): Promise<void> => {
  if (busy.value || secret.value) return
  busy.value = 'revoke'
  try {
    credentials.value = await revokeInstitutionApiCredential(props.institution.slug, credential.id)
    Message.success(t('adminInstitutionContent.credentialRevoked'))
  } catch {
    Message.error(t('adminInstitutionContent.credentialRevokeFailed'))
  } finally {
    busy.value = ''
  }
}
const copyText = async (value: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(value)
    Message.success(t('adminInstitutionContent.copied'))
  } catch {
    Message.error(t('adminInstitutionContent.copyFailed'))
  }
}
</script>

<style scoped>
.credential-panel { container: credentials / inline-size; color: var(--scholar-text-1); line-height: 1.55; overflow-wrap: anywhere; }
.section-head, .credential-card { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
h2 { font-size: 20px; }
h3 { font-size: 16px; }
.section-head p, .credential-card p, .empty p { margin-top: 4px; color: var(--scholar-text-2); font-size: 14px; }
.quota, .status-badge { flex: none; padding: 3px 9px; border-radius: 20px; font-size: 12px; font-weight: 600; }
.quota { color: var(--scholar-text-2); background: var(--scholar-bg-sidebar); border: 1px solid var(--scholar-divider); }
.secret-panel, .state, .credential-card { padding: 14px 16px; border-radius: 12px; }
.secret-panel { margin-top: 16px; border: 1px solid #e1c89e; background: #fffaef; }
.initial-prompt {margin-top:16px; padding:14px 16px; border:1px solid var(--scholar-border-input); border-radius:12px; background:var(--scholar-primary-light);}
.initial-prompt p {color:var(--scholar-text-2);font-size:14px;margin:4px 0 8px;}
.initial-prompt a {color:var(--scholar-primary);text-decoration:underline;text-underline-offset:3px;font-weight:600;}
.initial-prompt:focus-visible, .secret-panel:focus-visible { outline: 2px solid var(--scholar-primary); }
.secret-panel p { color: #794b14; font-size: 14px; }
.secret-row { margin-block: 10px; display: grid; grid-template-columns: 95px minmax(0, 1fr) auto; align-items: center; gap: 8px; }
.secret-row span, .id-row > span { color: var(--scholar-text-2); font-size: 13px; }
.existing { border-top: 1px solid var(--scholar-divider); margin-top: 22px; padding-top: 18px; }
.credential-list { list-style: none; display: grid; gap: 10px; margin-top: 10px; }
.credential-card, .state { border: 1px solid var(--scholar-divider); background: var(--scholar-bg-sidebar); }
.credential-main { min-width: 0; flex: 1; width: 100%; }
.credential-card p { font-size: 13px; }
.credential-card .scopes { color: var(--scholar-primary); }
.title-row, .id-row, .inline-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.id-row { margin-top: 8px; }
.status-active { background: #e6f4ea; color: #176139; }
.status-expired { background: #fff1d5; color: #744a11; }
.status-revoked { background: #fce9e7; color: #932c26; }
.state { margin-top: 10px; font-size: 14px; }
.rotate-label { display: block; margin: 16px 0 6px; font-weight: 600; }
@container credentials (max-width: 610px) {
  .section-head, .credential-card { flex-direction: column; gap: 8px; }
  .secret-row { grid-template-columns: minmax(0, 1fr); }
  .secret-row > button { justify-self: start; }
}
</style>
