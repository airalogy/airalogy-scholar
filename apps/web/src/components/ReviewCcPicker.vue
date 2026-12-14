<template>
  <div class="review-cc">
    <div class="cc-head">
      <span v-if="ids.length" class="cc-count">{{ t('reviewCc.count', { count: ids.length }) }}</span>
      <button
        ref="trigger"
        type="button"
        class="ws-text-action cc-toggle"
        :aria-expanded="expanded"
        :aria-controls="panelId"
        :disabled="disabled"
        @click="toggle"
      >
        <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span>
        {{ t(expanded ? 'reviewCc.close' : ids.length ? 'reviewCc.more' : 'reviewCc.open') }}
      </button>
    </div>
    <ul v-if="ids.length" class="cc-chips" :aria-label="t('governance.ccRecipients')">
      <li v-for="(id, index) in ids" :key="id" :class="{ invalid: !recipients.get(id)?.active || id === reviewerId }">
        <span>{{ label(id, index) }}</span>
        <button type="button" class="ws-text-action cc-remove" :disabled="disabled"
          :aria-label="t('reviewCc.remove', { name: label(id, index) })"
          @click="remove(id, index)">×</button>
      </li>
    </ul>
    <p v-if="expanded || ids.length" class="cc-hint">{{ t('reviewCc.hint') }}</p>
    <p v-if="reviewerId && ids.includes(reviewerId)" role="alert">{{ t('reviewCc.conflict') }}</p>
    <p v-if="ids.some(id => !recipients.get(id)?.active)" role="alert">{{ t('reviewCc.check') }}</p>
    <div :id="panelId" ref="panel" @keydown.esc.stop.prevent="toggle">
      <p v-if="ids.length >= limit" role="status">{{ t('reviewCc.limit', { limit }) }}</p>
      <IdentityPersonPicker
        v-else-if="expanded"
        search-only
        :search-label="t('reviewCc.search')"
        :slug="slug"
        :disabled="disabled"
        :selected-ids="ids"
        :excluded-id="reviewerId"
        @select="add"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CcRecipient } from '@/api/governance'
import type { IdentityPerson } from '@/api/identity'
import IdentityPersonPicker from './IdentityPersonPicker.vue'

const props = defineProps<{
  slug: string
  modelValue?: string[]
  recipients: Map<string, CcRecipient>
  reviewerId?: string
  disabled: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [ids: string[]]; remember: [person: CcRecipient] }>()
const { t } = useI18n()
const ids = computed(() => props.modelValue ?? [])
const expanded = ref(false)
const limit = 100
const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLDivElement>()
const panelId = useId()
const toggle = async (): Promise<void> => {
  expanded.value = !expanded.value
  await nextTick()
  const input = panel.value?.querySelector('input')
  if (input) input.focus()
  else trigger.value?.focus()
}
const label = (id: string, index: number): string => {
  const person = props.recipients.get(id)
  if (!person) return t('reviewCc.unknown', { index: index + 1 })
  const status = !person.active ? t('reviewCc.unavailable') : !person.linked ? t('identity.noAccount') : ''
  return [person.name, person.internalId, status].filter(Boolean).join(' · ')
}
const add = (person: IdentityPerson): void => {
  if (props.disabled || !person.is_active || person.id === props.reviewerId ||
    ids.value.includes(person.id) || ids.value.length >= limit) return
  emit('remember', {
    id: person.id, name: person.displayName?.trim() || person.name, active: true, linked: !!person.userId,
    internalId: /^legacy-(user|scholar):/i.test(person.internalId) ? null : person.internalId,
  })
  emit('update:modelValue', [...ids.value, person.id])
}
const remove = async (id: string, index: number): Promise<void> => {
  emit('update:modelValue', ids.value.filter(item => item !== id))
  await nextTick()
  const remaining = trigger.value?.closest('.review-cc')?.querySelectorAll<HTMLButtonElement>('.cc-remove')
  const next = remaining?.[index] ?? remaining?.[index - 1] ?? trigger.value
  next?.focus()
}
</script>

<style scoped>
.review-cc { grid-column: 1 / -1; min-width: 0; border-top: 1px solid var(--ws-line); padding-top: 8px; }
.cc-head, .cc-chips, .cc-chips li, .cc-toggle { display: flex; align-items: center; gap: 8px; }
.cc-head, .cc-chips { flex-wrap: wrap; }
.cc-count { font-size: 14px; font-weight: 600; color: var(--ws-ink); }
.cc-toggle, .cc-remove { border: 0; background: none; color: var(--ws-accent); cursor: pointer; }
.cc-toggle { padding: 4px 0; min-height: 34px; font: inherit; font-size: 14px; font-weight: 550; }
.cc-toggle span { font-size: 20px; line-height: 1; }
.review-cc .cc-chips { list-style: none; padding: 0; margin: 6px 0; }
.cc-chips li + li { margin-top: 0; }
.cc-chips li { border-radius: 8px; padding-inline-start: 10px; max-width: 100%; background: var(--ws-soft); color: var(--ws-accent); font-size: 14px; }
.cc-chips span { overflow-wrap: anywhere; }
.cc-chips .invalid { color: #9e351d; background: #fff2ec; }
.cc-remove { min-width: 32px; min-height: 32px; border-radius: 8px; color: inherit; font-size: 19px; }
.cc-hint { margin: 4px 0 10px; color: var(--ws-muted); font-size: 13px; line-height: 1.65; }
.review-cc :deep(.person-results) { max-height: 16rem; }
</style>
