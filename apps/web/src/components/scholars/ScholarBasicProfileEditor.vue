<template>
  <button v-if="profile" class="profile-entry" type="button" @click="open">{{ t('basicProfile.edit') }}</button>
  <a-modal v-if="visible && profile" :visible="visible" :title="t('basicProfile.heading', { name })"
    :width="'min(620px, 94vw)'" :mask-closable="false" :esc-to-close="!saving" :closable="!saving" @cancel="close">
    <form id="scholar-basic-form" class="profile-form" @submit.prevent="save">
      <p>{{ t('basicProfile.hint') }}</p>
      <fieldset v-if="canEditReading" :disabled="saving" class="reading">
        <div class="reading-heading">
          <label for="basic-pinyin">{{ t('basicProfile.pinyin') }}</label>
          <span>{{ t('basicProfile.pinyinInitial', { letter: profile.letter }) }}</span>
        </div>
        <input id="basic-pinyin" v-model="reading" autocomplete="off" autocapitalize="none"
          :spellcheck="false" maxlength="800" :disabled="releases.includes('pinyin')"
          :aria-invalid="invalidReading" aria-describedby="reading-hint">
        <p id="reading-hint" :class="{ invalid: invalidReading }">
          {{ t(invalidReading ? 'basicProfile.pinyinInvalid' : 'basicProfile.pinyinHint') }}
        </p>
        <label v-if="profile.manual.includes('pinyin')" class="follow-source">
          <input v-model="releases" type="checkbox" value="pinyin">{{ t('basicProfile.pinyinReset') }}
        </label>
        <label v-else-if="differentInitial" class="follow-source">
          <input v-model="applyInitial" type="checkbox">{{ t('basicProfile.pinyinApply') }}
        </label>
      </fieldset>
      <fieldset v-for="field in fields" :key="field" :disabled="saving">
        <label :for="'basic-' + field">{{ t('basicProfile.' + field) }}</label>
        <template v-if="!releases.includes(field)">
          <input v-if="field === 'title'" id="basic-title" v-model="title" maxlength="200">
          <textarea v-else-if="field === 'bio'" id="basic-bio" v-model="bio" rows="5" maxlength="20000" />
          <template v-else-if="field === 'units'">
            <p v-if="profile.officialUnits.length">{{ t('basicProfile.official') }}{{ profile.officialUnits.join(' / ') }}</p>
            <details v-if="profile.importedUnits?.length" class="source-units">
              <summary>{{ t('basicProfile.imported') }}</summary>
              <div v-for="item in profile.importedUnits" :key="item.name">
                {{ item.name }} · {{ t('basicProfile.' + item.role) }}
                <a v-if="resolveSafeHttpUrl(item.sourceUrl)" :href="resolveSafeHttpUrl(item.sourceUrl)"
                  target="_blank" rel="noopener noreferrer">{{ t('basicProfile.source') }} ↗</a>
              </div>
            </details>
            <p v-if="unmatched">{{ t('basicProfile.unmatched') }}</p>
            <div v-for="item in selected" :key="item.id" class="affiliation-row">
              <span>{{ item.label }}</span>
              <select v-if="profile.displayUnits" v-model="roles[item.id]" :aria-label="t('basicProfile.roleLabel', { name: item.label })"
                @change="unitTouched = true">
                <option v-for="role in roleOptions" :key="role" :value="role">{{ t('basicProfile.' + role) }}</option>
              </select>
              <button type="button" :aria-label="t('basicProfile.removeUnit', { name: item.label })"
                @click="units = units.filter(value => value !== item.id); unitTouched = true">
                <IconClose aria-hidden="true" />
              </button>
            </div>
            <a-select v-if="available.length" id="basic-units" :key="units.length" allow-search :placeholder="t('basicProfile.choose')"
              :options="available" :aria-label="t('basicProfile.choose')" :disabled="saving || units.length >= 50" @change="addUnit" />
            <p v-if="selected.length && profile.displayUnits" class="unit-hint">{{ t('basicProfile.appointmentHint') }}</p>
            <p v-if="primaryConflict" role="alert">{{ t('basicProfile.onePrimary') }}</p>
          </template>
          <template v-else>
            <div v-for="item in research" :key="item.key" class="research-row">
              <input v-model="item.name" required maxlength="200" :aria-label="t('basicProfile.topic')" :placeholder="t('basicProfile.topic')">
              <textarea v-model="item.description" rows="2" maxlength="4000" :aria-label="t('basicProfile.description')" :placeholder="t('basicProfile.description')" />
              <button type="button" @click="research = research.filter(row => row.key !== item.key)">{{ t('basicProfile.remove') }}</button>
            </div>
            <button id="basic-research" type="button" :disabled="research.length >= 50" @click="research.push({ key: ++seq, name: '', description: '' })">{{ t('basicProfile.add') }}</button>
          </template>
        </template>
        <label v-if="profile.manual.includes(field)" class="follow-source">
          <input v-model="releases" type="checkbox" :value="field">{{ t('basicProfile.follow') }}
        </label>
      </fieldset>
      <p v-if="errorText" role="alert">{{ errorText }}
        <button v-if="conflict" type="button" @click="reload">{{ t('basicProfile.reload') }}</button>
      </p>
    </form>
    <template #footer>
      <button type="button" class="secondary-action" :disabled="saving" @click="close">{{ t('common.cancel') }}</button>
      <button class="primary-action" form="scholar-basic-form" type="submit" :disabled="saving || conflict || primaryConflict || invalidReading || !dirty">{{ t('basicProfile.save') }}</button>
    </template>
  </a-modal>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { IconClose } from '@arco-design/web-vue/es/icon'
import { useI18n } from 'vue-i18n'
import { ApiError } from '@/api/client'
import { getBasicProfile, saveBasicProfile, type BasicProfile, type ProfileField, type ProfileChanges } from '@/api/scholarBasicProfile'
import { resolveSafeHttpUrl } from '@/utils/url'
import type { ResearchDirection, AffiliationRole } from '@/api/scholars'

const props = defineProps<{ scholarId: string; name: string }>()
const emit = defineEmits<{ saved: [] }>()
const { t } = useI18n()
const fields: ProfileField[] = ['title', 'units', 'research', 'bio']
const profile = ref<BasicProfile | null>(null)
const visible = ref(false)
const saving = ref(false)
const conflict = ref(false)
const errorText = ref('')
const releases = ref<ProfileField[]>([])
const title = ref('')
const reading = ref('')
const applyInitial = ref(false)
const canEditReading = computed(() => profile.value?.pinyin !== undefined &&
  /^\p{Script=Han}[\p{Script=Han}\s·]*$/u.test(props.name.trim()))
const differentInitial = computed(() => Boolean(profile.value?.pinyin) &&
  profile.value?.pinyin?.[0]?.toUpperCase() !== profile.value?.letter)
const invalidReading = computed(() => {
  if (!canEditReading.value || releases.value.includes('pinyin') || reading.value === profile.value?.pinyin) return false
  const parts = reading.value.normalize('NFKC').trim().toLowerCase().split(/[\s'’-]+/u)
  return parts.length !== props.name.match(/\p{Script=Han}/gu)?.length ||
    parts.some(part => !/^(?:u:|[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]){1,7}$/u.test(part))
})
const bio = ref('')
const units = ref<string[]>([])
const unitTouched = ref(false)
const research = ref<Array<ResearchDirection & { key: number }>>([])
const controller = new AbortController()
let seq = 0
const roles = ref<Record<string, AffiliationRole>>({})
const roleOptions: AffiliationRole[] = ['unspecified', 'primary', 'joint']
const original = computed(() => profile.value?.displayUnits ?? profile.value?.unitIds.map((id, index) => ({
  id, name: profile.value?.unitNames[index] ?? '', role: 'unspecified' as const,
})) ?? [])
const retained = computed(() => original.value.filter(unit => unit.id.startsWith('keep:')))
const options = computed(() => [
  ...retained.value.map(unit => ({ value: unit.id, label: unit.name + ' · ' + t('basicProfile.retained') })),
  ...(profile.value?.options.map(o => ({ value: o.id, label: o.label })) ?? []),
])
const unmatched = computed(() => retained.value.length > 0)
const available = computed(() => options.value.filter(option => !units.value.includes(option.value)))
const addUnit = (value: unknown): void => {
  if (typeof value === 'string' && available.value.some(option => option.value === value)) {
    units.value.push(value)
    unitTouched.value = true
  }
}
const selected = computed(() => units.value.map(id => ({
  id, label: options.value.find(item => item.value === id)?.label ?? '',
  role: roles.value[id] ?? 'unspecified',
})))
const primaryConflict = computed(() => !releases.value.includes('units') &&
  selected.value.filter(item => item.role === 'primary').length > 1)
const changes = computed((): ProfileChanges => {
  const p = profile.value
  if (!p) return {}
  const result: ProfileChanges = {}
  if (canEditReading.value && (reading.value !== p.pinyin || applyInitial.value)) result.pinyin = reading.value.trim()
  if (title.value !== p.title) result.title = title.value.trim()
  if (bio.value !== p.bio) result.bio = bio.value.trim()
  if (unitTouched.value && (selected.value.length !== original.value.length ||
    selected.value.some((item, index) => item.id !== original.value[index]?.id || item.role !== original.value[index]?.role))) {
    result.units = p.displayUnits ? selected.value.map(({ id, role }) => ({ id, role })) : units.value
  }
  const items = research.value.map(({ name, description }) => ({ name, description }))
  if (JSON.stringify(items) !== JSON.stringify(p.research)) result.research = items
  for (const key of releases.value) result[key] = null
  return result
})
const dirty = computed(() => Object.keys(changes.value).length > 0)
const open = (): void => {
  const p = profile.value
  if (!p) return
  title.value = p.title
  reading.value = p.pinyin ?? ''
  applyInitial.value = false
  bio.value = p.bio
  units.value = original.value.map(item => item.id)
  roles.value = Object.fromEntries(options.value.map(option => [option.value,
    original.value.find(item => item.id === option.value)?.role ?? 'unspecified']))
  unitTouched.value = false
  research.value = p.research.map(r => ({ ...r, key: ++seq }))
  releases.value = []
  errorText.value = ''
  conflict.value = false
  visible.value = true
}
const close = (): void => { if (!saving.value) visible.value = false }
const reload = async (): Promise<void> => {
  try {
    profile.value = await getBasicProfile(props.scholarId, controller.signal)
    if (visible.value) open()
  } catch (error) {
    if (controller.signal.aborted) return
    if (error instanceof ApiError && [401, 403, 404].includes(error.response.status)) {
      visible.value = false
      profile.value = null
    } else errorText.value = t('basicProfile.failed')
  }
}
const save = async (): Promise<void> => {
  if (!profile.value || saving.value || conflict.value || primaryConflict.value || invalidReading.value || !dirty.value) return
  if (changes.value.research?.some(r => !r.name.trim())) { errorText.value = t('basicProfile.required'); return }
  saving.value = true
  errorText.value = ''
  try {
    profile.value = await saveBasicProfile(props.scholarId, profile.value.version, changes.value)
    if (!controller.signal.aborted) { visible.value = false; emit('saved') }
  } catch (error) {
    conflict.value = error instanceof ApiError && error.response.status === 409
    errorText.value = t(conflict.value ? 'basicProfile.conflict' : 'basicProfile.failed')
  } finally { saving.value = false }
}
onMounted(reload)
onBeforeUnmount(() => controller.abort())
</script>

<style scoped>
.profile-entry { border: 1px solid var(--scholar-border-input); border-radius: 8px; padding: 8px 14px; color: var(--scholar-primary); background: white; cursor: pointer; font-size: 14px; }
.profile-entry:hover { border-color: var(--scholar-primary); background: var(--scholar-primary-light); }
.profile-form { display: grid; gap: 16px; max-height: 64vh; overflow-y: auto; padding: 2px 8px; }
.profile-form fieldset, .research-row { display: grid; gap: 6px; }
.profile-form fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
.profile-form p { margin: 0; line-height: 1.55; color: var(--color-text-2); }
.reading-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
.reading-heading span, .reading p { font-size: 13px; color: var(--color-text-2); }
.reading p.invalid { color: rgb(var(--danger-6)); }
.affiliation-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(90px, auto) 30px; gap: 8px; align-items: center; padding: 4px 0; overflow-wrap: anywhere; }
.affiliation-row select { border: 1px solid var(--scholar-border-input); padding: 6px 8px; border-radius: 7px; color: var(--color-text-1); background: var(--color-bg-1); font: inherit; }
.profile-form .affiliation-row button { display: grid; place-items: center; padding: 0; border-radius: 6px; width: 30px; height: 32px; color: var(--color-text-2); }
.profile-form .affiliation-row button:hover { background: var(--color-fill-2); }
.source-units, .unit-hint { font-size: 13px; line-height: 1.65; overflow-wrap: anywhere; }
.source-units summary { cursor: pointer; color: var(--scholar-primary); }
.source-units a { margin-inline-start: 6px; color: var(--scholar-primary); }
.profile-form label { font-weight: 600; }
.profile-form input:not([type=checkbox]), .profile-form textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--color-border-2); border-radius: 4px; padding: 7px 9px; font: inherit; }
.profile-form button, .follow-source { justify-self: start; }
.profile-form button { padding: 3px 0; color: var(--scholar-primary); background: none; border: 0; cursor: pointer; }
.profile-form [role=alert] { color: var(--color-danger-6, #ae342c); }
.profile-form button:disabled, .primary-action:disabled, .secondary-action:disabled { cursor: not-allowed; opacity: .55; }
.profile-form .research-row input { font-weight: 500; }
.profile-form .follow-source { font-size: 13px; font-weight: 400; }
.research-row { border-left: 2px solid var(--color-border-2); padding-left: 10px; }
.primary-action, .secondary-action { padding: 7px 16px; border-radius: 4px; font: inherit; cursor: pointer; }
.secondary-action { border: 1px solid var(--color-border-2); background: var(--color-bg-1); color: var(--color-text-1); }
.primary-action { margin-left: 8px; border: 1px solid var(--scholar-primary); color: white; background: var(--scholar-primary); }
</style>
