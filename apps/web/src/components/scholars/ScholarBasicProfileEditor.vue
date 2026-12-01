<template>
  <button v-if="profile" class="profile-entry" type="button" @click="open">{{ t('basicProfile.edit') }}</button>
  <a-modal v-if="visible && profile" :visible="visible" :title="t('basicProfile.heading', { name })"
    :width="'min(620px, 94vw)'" :mask-closable="false" :esc-to-close="!saving" :closable="!saving" @cancel="close">
    <form id="scholar-basic-form" class="profile-form" @submit.prevent="save">
      <p>{{ t('basicProfile.hint') }}</p>
      <fieldset v-for="field in fields" :key="field" :disabled="saving">
        <label :for="'basic-' + field">{{ t('basicProfile.' + field) }}</label>
        <template v-if="!releases.includes(field)">
          <input v-if="field === 'title'" id="basic-title" v-model="title" maxlength="200">
          <textarea v-else-if="field === 'bio'" id="basic-bio" v-model="bio" rows="5" maxlength="20000" />
          <template v-else-if="field === 'units'">
            <p v-if="profile.officialUnits.length">{{ t('basicProfile.official') }}{{ profile.officialUnits.join(' / ') }}</p>
            <p v-if="profile.unitNames.length">{{ t('basicProfile.current') }}{{ profile.unitNames.join(' / ') }}</p>
            <a-select id="basic-units" v-model="units" multiple allow-search allow-clear :placeholder="t('basicProfile.choose')"
              :options="options" :aria-label="t('basicProfile.units')" @change="unitTouched = true" />
            <p v-if="unmatched">{{ t('basicProfile.unmatched') }}
              <button type="button" @click="units = []; unitTouched = true">{{ t('basicProfile.clear') }}</button>
            </p>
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
      <button class="primary-action" form="scholar-basic-form" type="submit" :disabled="saving || conflict || !dirty">{{ t('basicProfile.save') }}</button>
    </template>
  </a-modal>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ApiError } from '@/api/client'
import { getBasicProfile, saveBasicProfile, type BasicProfile, type ProfileField, type ProfileChanges } from '@/api/scholarBasicProfile'
import type { ResearchDirection } from '@/api/scholars'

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
const bio = ref('')
const units = ref<string[]>([])
const unitTouched = ref(false)
const research = ref<Array<ResearchDirection & { key: number }>>([])
const controller = new AbortController()
let seq = 0
const options = computed(() => profile.value?.options.map(o => ({ value: o.id, label: o.label })) ?? [])
const unmatched = computed(() => profile.value && profile.value.unitNames.length !== profile.value.unitIds.length)
const changes = computed((): ProfileChanges => {
  const p = profile.value
  if (!p) return {}
  const result: ProfileChanges = {}
  if (title.value !== p.title) result.title = title.value.trim()
  if (bio.value !== p.bio) result.bio = bio.value.trim()
  if (unitTouched.value && (unmatched.value || JSON.stringify(units.value) !== JSON.stringify(p.unitIds))) result.units = units.value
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
  bio.value = p.bio
  units.value = [...p.unitIds]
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
  if (!profile.value || saving.value || conflict.value || !dirty.value) return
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
.profile-entry { border: 1px solid white; border-radius: 20px; padding: 7px 16px; color: white; background: transparent; cursor: pointer; align-self: flex-start; }
.profile-form { display: grid; gap: 16px; max-height: 64vh; overflow-y: auto; padding: 2px 8px; }
.profile-form fieldset, .research-row { display: grid; gap: 6px; }
.profile-form fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
.profile-form p { margin: 0; line-height: 1.55; color: var(--color-text-2); }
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
