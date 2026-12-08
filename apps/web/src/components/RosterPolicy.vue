<template>
  <form class="ws-card roster-policy" @submit.prevent="submit">
    <h3>{{ t('roster.settings') }}</h3>
    <p>{{ t('roster.policyHint') }}</p>
    <label class="inline"
      ><input v-model="draft.keepProfiles" type="checkbox" /> {{ t('roster.keep') }}</label
    >
    <label
      >{{ t('roster.audience')
      }}<select v-model="draft.audience">
        <option value="site">{{ t('roster.site') }}</option>
        <option value="authenticated">{{ t('roster.authenticated') }}</option>
      </select></label
    >
    <fieldset v-for="(g, index) in draft.groups" :key="g.key">
      <legend>{{ t('roster.group', { n: index + 1 }) }}</legend>
      <div class="inputs">
        <label>{{ t('roster.zh') }}<input v-model.trim="g.zh" maxlength="64" required /></label
        ><label>{{ t('roster.en') }}<input v-model.trim="g.en" maxlength="64" required /></label>
        <label
          >{{ t('roster.rules')
          }}<select v-model="g.mode">
            <option value="manual">{{ t('roster.manual') }}</option>
            <option value="works">{{ t('roster.modeWorks') }}</option>
            <option value="all">{{ t('roster.modeAll') }}</option>
          </select></label
        >
      </div>
      <p>{{ t('roster.labels') }}</p>
      <div class="options">
        <label v-for="code in codes" :key="code" class="inline"
          ><input v-model="g.codes" type="checkbox" :value="code" /> {{ identity(code) }}</label
        >
      </div>
      <button type="button" @click="draft.groups.splice(index, 1)">{{ t('roster.remove') }}</button>
    </fieldset>
    <p v-if="invalid" role="alert">{{ t('roster.groupInvalid') }}</p>
    <div class="options">
      <button type="button" :disabled="draft.groups.length >= 24" @click="add">
        {{ t('roster.add') }}
      </button>
      <button class="ws-primary" type="submit">{{ t('roster.preview') }}</button>
    </div>
  </form>
</template>
<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { codes, type RosterSettings, type RosterPolicy } from '@/api/roster'
const props = defineProps<{ settings: RosterSettings }>()
const emit = defineEmits<{ preview: [policy: RosterPolicy]; invalidate: [] }>()
const { t } = useI18n()
const copy = (p: RosterPolicy): RosterPolicy => JSON.parse(JSON.stringify(p)) as RosterPolicy
const draft = ref(copy(props.settings.policy)),
  invalid = ref(false)
watch(
  () => props.settings,
  (s) => {
    draft.value = copy(s.policy)
  },
)
watch(
  draft,
  () => {
    emit('invalidate')
    invalid.value = false
  },
  { deep: true, flush: 'sync' },
)
const identity = (c: string): string =>
  t(c === 'unknown' ? 'roster.unknown' : 'personnel.codes.' + c)
const add = (): void => {
  draft.value.groups.push({
    key: 'g-' + Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
    zh: '',
    en: '',
    codes: [],
    mode: 'manual',
  })
}
const submit = (): void => {
  invalid.value = draft.value.groups.some((g) => !g.zh || !g.en || !g.codes.length)
  if (!invalid.value) emit('preview', copy(draft.value))
}
</script>
<style scoped>
.roster-policy,
.roster-policy fieldset,
.roster-policy label:not(.inline) {
  display: grid;
  gap: 0.55rem;
}
.roster-policy {
  gap: 1rem;
}
.roster-policy fieldset {
  min-width: 0;
  border: 1px solid var(--scholar-border-light, #ddd);
  border-radius: 12px;
  padding: 1rem;
}
.inputs {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: repeat(auto-fit, minmax(min(12rem, 100%), 1fr));
}
.options,
.inline {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}
.roster-policy fieldset > button {
  justify-self: start;
}
</style>
