<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { fields, type Limits } from '@/api/resourceAccess'

const props = defineProps<{ settings: Limits; busy: boolean }>()
const emit = defineEmits<{ save: [settings: Limits, reason: string] }>()
const { t } = useI18n()
const label = (key: string): string => t('resourceAccess.' + key)
const form = reactive({ ...props.settings })
const reason = ref('')
const max = { downloads10: 500, downloads24: 5000, unique10: 500, unique24: 5000, theses24: 5000, requests1: 300, parallel: 20, cooldown: 1440, retention: 3650 }
const valid = computed(() => fields.every(k => Number.isInteger(form[k]) && form[k] <= max[k]
  && (k === 'retention' ? form[k] === 0 || form[k] >= 7 : form[k] > 0))
  && form.downloads10 <= form.downloads24 && form.unique10 <= form.unique24 && form.theses24 <= form.unique24)
const submit = (): void => {
  if (valid.value && !props.busy && reason.value.trim().length >= 3) emit('save', { ...form }, reason.value.trim())
}
</script>

<template>
  <form class="policy" @submit.prevent="submit">
    <h2>{{ label('limits') }}</h2>
    <p>{{ label('limitsHint') }}</p>
    <div class="limits">
      <label v-for="key in fields" :key="key">
        {{ label(key) }}
        <input v-model.number="form[key]" type="number" required :name="key"
          :min="key === 'retention' ? 0 : 1" :max="max[key]" />
      </label>
    </div>
    <p v-if="!valid" class="invalid" role="alert">{{ label('invalid') }}</p>
    <p>{{ label('retainHint') }}</p>
    <label class="alert-toggle"><input v-model="form.alerts" type="checkbox" />{{ label('alertsOn') }}</label>
    <label>{{ label('reason') }}
      <textarea v-model="reason" rows="2" required minlength="3" maxlength="500" />
    </label>
    <button class="primary" :disabled="busy || !valid || reason.trim().length < 3">{{ label('save') }}</button>
  </form>
</template>

<style scoped>
.policy { display:grid; gap:16px; }
.limits { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,205px),1fr)); gap:16px; }
.alert-toggle { display:flex; align-items:center; }
.alert-toggle input { width:17px; height:17px; accent-color:var(--scholar-primary); flex:none; }
button { justify-self:start; }
</style>
