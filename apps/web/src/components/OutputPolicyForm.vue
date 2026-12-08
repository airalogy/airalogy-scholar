<template>
  <details class="ws-card claim-disclosure">
    <summary>{{ t('outputs.settings') }}</summary>
    <OutputDelegations v-if="ready" v-model="draft.delegates" :slug="slug" :nodes="nodes" />
    <form class="policy-form" @submit.prevent="save">
      <p>{{ t('outputs.policyHint') }}</p>
      <fieldset class="policy-visibility">
        <legend>{{ t('outputs.policyScope') }}</legend>
        <label><input v-model="draft.enabled" type="checkbox" />{{ t('outputs.enable') }}</label>
        <label
          ><input v-model="draft.campus" type="checkbox" /><span
            >{{ t('outputs.campusOption') }}<small>{{ t('outputs.earlyShort') }}</small></span
          ></label
        >
        <label
          ><input v-model="draft.site" type="checkbox" /><span
            >{{ t('outputs.siteOption') }}<small>{{ t('outputs.siteShort') }}</small></span
          ></label
        >
      </fieldset>
      <section class="policy-group">
        <h4>{{ t('outputs.policySteps') }}</h4>
        <p v-if="!draft.stages.length" class="ws-muted">{{ t('outputs.noSteps') }}</p>
        <fieldset class="policy-stage" v-for="(s, i) in draft.stages" :key="s.key">
          <legend>{{ t('outputs.stage') }} {{ i + 1 }}</legend>
          <label
            >{{ t('routing.stageName') }}<input v-model.trim="s.label" maxlength="80" required
          /></label>
          <label
            >{{ t('outputs.space')
            }}<select v-model="s.space">
              <option value="lab">{{ t('outputs.lab') }}</option>
              <option value="unit">{{ t('outputs.unit') }}</option>
            </select></label
          >
          <label
            >{{ t('outputs.destination')
            }}<select v-model="s.nodeId" required>
              <option value="" disabled>{{ t('outputs.unitPlaceholder') }}</option>
              <option value="publication">{{ t('outputs.publicationUnits') }}</option>
              <option v-for="n in nodes" :key="n.id" :value="n.id">{{ n.name }}</option>
              <option
                v-if="
                  s.nodeId && s.nodeId !== 'publication' && !nodes.some((n) => n.id === s.nodeId)
                "
                :value="s.nodeId"
              >
                {{ s.nodeId }}
              </option>
            </select></label
          >
          <fieldset class="identity-options">
            <legend>{{ t('routing.identities') }}</legend>
            <small>{{ t('outputs.identitiesHint') }}</small>
            <div>
              <label v-for="code in identityCodes" :key="code"
                ><input v-model="s.codes" type="checkbox" :value="code" />{{
                  t('personnel.codes.' + code)
                }}</label
              >
            </div>
          </fieldset>
          <label><input v-model="s.waive" type="checkbox" /> {{ t('outputs.waiver') }}</label>
          <button type="button" @click="draft.stages.splice(i, 1)">
            {{ t('routing.remove') }}
          </button>
        </fieldset>
        <div class="output-search">
          <label>{{ t('outputs.findUnit') }}<input v-model="q" maxlength="100" /></label
          ><button type="button" @click="find">{{ t('outputs.find') }}</button>
        </div>
        <button
          type="button"
          :disabled="draft.stages.length >= 8"
          @click="
            draft.stages.push({
              key: cryptoId(),
              label: '',
              space: 'unit',
              nodeId: '',
              codes: [],
              waive: false,
            })
          "
        >
          {{ t('routing.addStage') }}
        </button>
      </section>
      <section class="policy-group policy-save">
        <h4>{{ t('outputs.policySave') }}</h4>
        <label
          >{{ t('governance.reason') }}<input v-model.trim="notes" maxlength="500" required
        /></label>
        <button class="ws-primary" :disabled="busy || !ready">{{ t('outputs.save') }}</button>
      </section>
    </form>
    <p v-if="msg" role="status">{{ msg }}</p>
  </details>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import OutputDelegations from './OutputDelegations.vue'
import type { Delegate } from '@/api/outputClaims'
import { identityCodes } from '@/api/personnel-governance'
import { loadReviewAdmin } from '@/api/governance'
import { outputsGet, outputsPost, type OutputSettings, type OutputStage } from '@/api/outputClaims'
const props = defineProps<{ slug: string }>(),
  emit = defineEmits<{ changed: [] }>(),
  { t } = useI18n(),
  ctrl = new AbortController()
const nodes = ref<{ id: string; name: string }[]>([]),
  revision = ref(0),
  ready = ref(false),
  busy = ref(false),
  msg = ref(''),
  notes = ref(''),
  q = ref('')
const cryptoId = (): string => crypto.randomUUID()
const draft = ref({
  enabled: false,
  campus: false,
  site: false,
  delegates: undefined as Delegate[] | undefined,
  stages: [] as (OutputStage & { key: string })[],
})
const set = (s: OutputSettings): void => {
  revision.value = s.revision
  draft.value = {
    ...s.policy,
    delegates: s.policy.delegates,
    site: s.policy.site === true,
    stages: s.policy.stages.map((x) => ({ ...x, key: cryptoId() })),
  }
}
const find = async (): Promise<void> => {
  try {
    nodes.value = (await loadReviewAdmin(props.slug, ctrl.signal, 0, q.value)).nodes
  } catch (e) {
    msg.value = String(e)
  }
}
onMounted(async () => {
  try {
    set(await outputsGet(props.slug, '/policy', {}, ctrl.signal))
    ready.value = true
    await find()
  } catch (e) {
    msg.value = String(e)
  }
})
const save = async (): Promise<void> => {
  if (busy.value) return
  busy.value = true
  try {
    const policy = {
      ...draft.value,
      stages: draft.value.stages.map(({ label, space, nodeId, codes, waive }) => ({
        label,
        space,
        nodeId,
        codes,
        waive,
      })),
    }
    set(
      await outputsPost(
        props.slug,
        '/policy',
        { revision: revision.value, policy, notes: notes.value },
        ctrl.signal,
      ),
    )
    notes.value = ''
    msg.value = t('outputs.saved')
    emit('changed')
  } catch (e) {
    msg.value = String(e)
  } finally {
    busy.value = false
  }
}
onUnmounted(() => ctrl.abort())
</script>
