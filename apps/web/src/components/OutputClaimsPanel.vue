<template>
  <section class="ws-panel claims output-ui">
    <header class="claim-heading">
      <div>
        <component :is="admin ? 'h2' : 'h1'">{{ t('outputs.title') }}</component>
        <p>{{ t('outputs.hint') }}</p>
      </div>
      <OutputCatalogueLink v-if="page.enabled" :slug="slug" />
    </header>
    <OutputPolicyForm v-if="admin" :slug="slug" @changed="load(0)" />
    <div v-if="error" class="ws-message" role="alert">
      {{ error }} <button @click="load(offset)">{{ t('adminHome.retry') }}</button>
    </div>
    <p v-if="busy" role="status">{{ t('common.loading') }}</p>
    <p v-if="ready && !page.enabled" class="ws-card">{{ t('outputs.disabled') }}</p>
    <template v-if="page.enabled || page.items.length || (admin && ready)">
      <div class="ws-card claim-inbox" :aria-busy="busy">
        <header class="inbox-heading">
          <h3>{{ t('outputs.' + scope) }}</h3>
          <label v-if="admin || page.enabled" class="scope-picker"
            >{{ t('outputs.view') }}
            <select
              :value="scope"
              :disabled="busy"
              @change="switchScope(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="s in availableViews" :key="s" :value="s">
                {{ t('outputs.' + s) }}
              </option>
            </select>
          </label>
          <button :disabled="busy" @click="load(offset)">
            <icon-refresh aria-hidden="true" />{{ t('outputs.refresh') }}
          </button>
        </header>
        <nav
          v-if="admin || page.enabled"
          class="claim-scopes ws-tabs"
          :aria-label="t('outputs.view')"
        >
          <button
            v-for="s in availableViews"
            :key="s"
            :aria-pressed="scope === s"
            :disabled="busy"
            @click="switchScope(s)"
          >
            {{ t('outputs.' + s) }}
          </button>
        </nav>

        <p v-if="!busy && !page.items.length" class="claim-empty">
          <icon-empty aria-hidden="true" />{{ t('outputs.empty') }}
        </p>
        <article v-for="x in page.items" :key="x.id" class="claim-record">
          <header class="record-heading">
            <span
              class="claim-status"
              :data-status="
                ['open', 'formal'].includes(x.correction ?? '') ? 'correctionPending' : x.status
              "
              >{{
                t(
                  'outputs.' +
                    (['open', 'formal'].includes(x.correction ?? '')
                      ? 'correctionPending'
                      : x.status),
                )
              }}</span
            >
            <h4>{{ x.title }}</h4>
          </header>
          <p v-if="x.doi" class="record-doi">DOI · {{ x.doi }}</p>
          <template v-if="scope !== 'campus'">
            <dl class="byline-pair">
              <div>
                <dt>{{ t('outputs.byline') }}</dt>
                <dd>{{ x.byline }}</dd>
              </div>
              <div>
                <dt>{{ t('outputs.nominee') }}</dt>
                <dd>{{ x.name }}</dd>
              </div>
            </dl>
            <p v-if="x.correction" class="claim-wait">
              {{ t('outputs.correction_' + x.correction) }}
            </p>
            <p v-if="x.correctionCaseStatus" class="ws-muted">
              {{ t('outputs.formalResult') }} · {{ t('outputs.case_' + x.correctionCaseStatus) }}
            </p>
            <p v-if="x.waiting" class="claim-wait">
              {{ t('outputs.waitingAt') }} · {{ x.waiting }}
            </p>
            <p v-if="!x.fresh" class="claim-warning">{{ t('outputs.stale') }}</p>
            <label
              v-if="
                scope === 'queue' && x.fresh && !['open', 'formal'].includes(x.correction ?? '')
              "
              class="batch-choice"
              ><input v-model="selected" type="checkbox" :value="x.id" :disabled="busy" />{{
                t('outputs.select')
              }}</label
            >
            <div
              v-if="allActions(x).length || (x.changeCaseId && scope !== 'queue')"
              class="ws-actions claim-actions"
            >
              <button
                v-for="a in allActions(x)"
                :key="a"
                :class="{ 'ws-primary': a === 'accept' || a === 'approve' }"
                :disabled="busy"
                @click="prepare([x], a)"
              >
                {{ t('outputs.' + a) }}
              </button>
              <router-link
                v-if="x.changeCaseId && scope !== 'queue'"
                :to="{ name: 'ReviewProgress', params: { caseId: x.changeCaseId } }"
                >{{
                  t(x.correctionCaseStatus ? 'outputs.formalCorrection' : 'outputs.forwarded')
                }}
                →</router-link
              >
            </div>
            <OutputClaimDetails :item="x" />
          </template>
        </article>
        <button
          v-if="selected.length"
          class="ws-primary"
          :disabled="busy"
          @click="
            prepare(
              page.items.filter((i) => selected.includes(i.id)),
              'approve',
            )
          "
        >
          {{ t('outputs.batch') }} ({{ selected.length }})
        </button>
        <nav v-if="offset || page.next !== null" class="ws-actions">
          <button v-if="offset" :disabled="busy" @click="load(Math.max(0, offset - 25))">
            {{ t('roster.previous') }}
          </button>
          <button v-if="page.next !== null" :disabled="busy" @click="load(page.next)">
            {{ t('roster.next') }}
          </button>
        </nav>
      </div>
      <OutputUnitDesk v-if="page.enabled" :slug="slug" :admin="!!admin" @changed="load(0)" />
      <OutputNomination v-if="page.enabled" :slug="slug" :admin="!!admin" @changed="load(0)" />
    </template>
    <dialog
      ref="dialog"
      class="ws-card claim-dialog"
      :aria-label="t('outputs.preview')"
      @close="pending = []"
    >
      <form @submit.prevent="confirm">
        <h3>{{ t('outputs.preview') }} · {{ op ? t('outputs.' + op) : '' }}</h3>
        <ul>
          <li v-for="x in pending" :key="x.id">{{ x.title }} · {{ x.byline }} → {{ x.name }}</li>
        </ul>
        <p>
          {{
            t(
              op === 'correct'
                ? 'outputs.correctHint'
                : op === 'decline'
                  ? 'outputs.declineHint'
                  : op === 'keepCorrection' || op === 'removeCorrection'
                    ? 'outputs.resolveHint'
                    : 'outputs.confirmHint',
            )
          }}
        </p>
        <label v-if="op === 'redirect'"
          >{{ t('outputs.recipient')
          }}<input v-model.trim="recipient" required maxlength="100" /></label
        ><label
          >{{ t(op === 'decline' ? 'outputs.optionalNote' : 'governance.reason')
          }}<input v-model.trim="notes" maxlength="500" :required="op !== 'decline'"
        /></label>
        <p v-if="error" role="alert">{{ error }}</p>
        <div class="ws-actions">
          <button class="ws-primary" :disabled="busy || (!notes && op !== 'decline')">
            {{ t('outputs.confirm') }}</button
          ><button type="button" :disabled="busy" @click="dialog?.close()">
            {{ t('roster.cancel') }}
          </button>
        </div>
      </form>
    </dialog>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { IconEmpty, IconRefresh } from '@arco-design/web-vue/es/icon'
import OutputCatalogueLink from './OutputCatalogueLink.vue'
import OutputClaimDetails from './OutputClaimDetails.vue'
import '@/theme/output-claims.css'
import OutputPolicyForm from './OutputPolicyForm.vue'
import OutputUnitDesk from './OutputUnitDesk.vue'
import OutputNomination from './OutputNomination.vue'
import { outputsGet, outputsPost, type OutputItem, type OutputPage } from '@/api/outputClaims'
const props = defineProps<{ slug: string; admin?: boolean }>(),
  { t } = useI18n(),
  ctrl = new AbortController(),
  adminViews = ['manage', 'corrections'] as const,
  views = ['mine', 'queue', 'lab', 'unit', 'campus'] as const
const availableViews = computed(() => (props.admin ? adminViews : views))
const scope = ref<string>(props.admin ? 'manage' : 'mine'),
  offset = ref(0),
  page = ref<OutputPage>({ items: [], enabled: false, next: null }),
  ready = ref(false),
  error = ref(''),
  busy = ref(false),
  selected = ref<string[]>([])
const dialog = ref<HTMLDialogElement | null>(null),
  op = ref(''),
  recipient = ref(''),
  notes = ref(''),
  pending = ref<OutputItem[]>([])
let generation = 0
const load = async (n: number): Promise<void> => {
  const g = ++generation
  busy.value = true
  error.value = ''
  selected.value = []
  try {
    const data = await outputsGet<OutputPage>(
      props.slug,
      '',
      { scope: scope.value, offset: n },
      ctrl.signal,
    )
    if (g === generation) {
      page.value = data
      offset.value = n
      ready.value = true
    }
  } catch (e) {
    if (g === generation) {
      page.value = { items: [], enabled: false, next: null }
      ready.value = false
      error.value = String(e)
    }
  } finally {
    if (g === generation) busy.value = false
  }
}
const switchScope = (s: string): void => {
  scope.value = s
  page.value.items = []
  void load(0)
}
const actions = (x: OutputItem): string[] => {
  if (x.correction === 'formal' || x.correction === 'open')
    return props.admin && x.canResolve && (x.correction === 'open' || x.canReopen)
      ? ['removeCorrection', 'keepCorrection']
      : []
  if (x.status === 'corrected') return []
  if (scope.value === 'mine') {
    const opts: string[] = []
    if (x.status === 'offered')
      return page.value.enabled && x.fresh ? ['accept', 'decline'] : ['decline']
    if (x.status === 'unit_verified' && page.value.enabled && x.fresh) opts.push('accept')
    if (['unit_verified', 'review', 'confirmed', 'forwarded'].includes(x.status))
      opts.push('correct')
    if (x.status === 'confirmed' && page.value.enabled) opts.push(x.hidden ? 'restore' : 'hide')
    return opts
  }
  if (!page.value.enabled || x.status === 'unit_verified') return []
  if (scope.value === 'unit' || scope.value === 'lab') return []
  if (x.status === 'forwarded') return scope.value === 'manage' && x.canReopen ? ['reopen'] : []
  if (scope.value === 'queue') return x.fresh ? ['approve', 'dispute', 'redirect'] : ['dispute']
  if (x.status === 'confirmed' && !x.fresh && scope.value === 'manage') return ['reopen', 'hide']
  if (x.status === 'confirmed') return [x.hidden ? 'restore' : 'hide']
  if (scope.value === 'manage')
    return ['disputed', 'declined'].includes(x.status) || !x.fresh ? ['reopen'] : ['dispute']
  return x.status === 'offered' ? (x.fresh ? ['accept', 'decline'] : ['decline']) : []
}
const allActions = (x: OutputItem): string[] => {
  const base = actions(x)
  if (
    props.admin &&
    page.value.enabled &&
    !['open', 'formal'].includes(x.correction ?? '') &&
    x.siteEligible &&
    (x.cleared || (x.fresh && ['confirmed', 'review', 'offered'].includes(x.status)))
  )
    base.push(x.cleared ? 'blockSite' : 'clearSite')
  return base
}
const prepare = (rows: OutputItem[], a: string): void => {
  pending.value = rows
  op.value = a
  recipient.value = ''
  notes.value = ''
  error.value = ''
  dialog.value?.showModal()
}
const confirm = async (): Promise<void> => {
  if ((!notes.value && op.value !== 'decline') || busy.value || !pending.value.length) return
  busy.value = true
  try {
    await outputsPost(
      props.slug,
      '/decisions',
      {
        items: pending.value.map((x) => ({
          id: x.id,
          revision: x.revision,
          action: op.value,
          notes: notes.value,
          ...(op.value === 'redirect' ? { recipient: recipient.value } : {}),
        })),
      },
      ctrl.signal,
    )
    dialog.value?.close()
    await load(offset.value)
  } catch (e) {
    error.value = String(e)
  } finally {
    busy.value = false
  }
}
onMounted(() => load(0))
onUnmounted(() => {
  generation++
  ctrl.abort()
})
</script>
