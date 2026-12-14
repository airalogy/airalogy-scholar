<template>
  <div class="identity-person-picker">
    <div class="person-search" @keydown.enter.prevent.stop="!$event.isComposing && search(0)">
      <a-input
        v-model="query"
        :input-attrs="{ 'aria-label': searchLabel || $t('identity.searchPeople') }"
        :placeholder="searchLabel || $t('identity.searchPeople')"
        :max-length="100"
        :disabled="disabled"
      />
      <a-button html-type="button" @click="search(0)" :loading="loading" :disabled="disabled || (searchOnly && !query.trim())">{{
        $t('common.search')
      }}</a-button>
    </div>
    <p v-if="errorKey" role="alert">{{ $t(errorKey) }}</p>
    <ul v-if="people.length" class="person-results">
      <li v-for="person in people" :key="person.id">
        <button
          type="button"
          :disabled="disabled || loading || !!blockedReason(person)"
          :aria-pressed="selectedIds ? selectedIds.includes(person.id) : selectedId === person.id"
          @click="$emit('select', person)"
        >
          <strong>{{ person.displayName?.trim() || person.name }}</strong>
          <small v-if="selectedIds" class="account-state">{{ $t(blockedReason(person) || 'reviewCc.add') }}</small>
          <small v-else class="account-state">{{ person.userId ? $t('identity.linkedAccount') : $t('identity.noAccount') }}</small>
          <span class="person-reference">{{ isMigrationId(person.internalId) ? $t('memberDesk.pendingId') : $t('identity.primaryId') + '：' + person.internalId }}</span>
          <small v-if="selectedIds && !person.userId" class="person-reference">{{ $t('identity.noAccount') }}</small>
          <small v-if="person.email" class="person-email">{{ person.email }}</small>
        </button>
      </li>
    </ul>
    <p v-if="searched && !errorKey && !loading && !people.length" role="status">{{ $t('identity.noPeople') }}</p>
    <a-pagination
      v-if="total > 20"
      :total="total"
      :current="page"
      :page-size="20"
      :disabled="disabled"
      simple
      @change="changePage"
    />
  </div>
</template>

<script lang="ts">
export const isMigrationId = (id: string): boolean =>
  /^legacy-(?:user|scholar):[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
</script>

<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { identityErrorKey, listIdentityPeople, type IdentityPerson } from '@/api/identity'
const props = defineProps<{
  slug: string
  selectedId?: string
  selectedIds?: string[]
  excludedId?: string
  searchOnly?: boolean
  searchLabel?: string
  requireAccount?: boolean
  disabled?: boolean
  allowInactive?: boolean
}>()
defineEmits<{ select: [person: IdentityPerson] }>()
const query = ref('')
const searched = ref(false)
const blockedReason = (person: IdentityPerson): string => {
  if (props.selectedIds?.includes(person.id)) return 'reviewCc.added'
  if (props.excludedId === person.id) return 'reviewCc.reviewer'
  if (!props.allowInactive && !person.is_active) return 'reviewCc.unavailable'
  if (props.requireAccount && !person.userId) return 'identity.noAccount'
  return ''
}
const people = ref<IdentityPerson[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const errorKey = ref('')
let controller: AbortController | undefined
const search = async (offset = 0): Promise<void> => {
  if (props.searchOnly && (props.disabled || !query.value.trim())) return
  controller?.abort()
  const request = new AbortController()
  controller = request
  loading.value = true
  errorKey.value = ''
  try {
    const result = await listIdentityPeople(props.slug, query.value.trim(), offset, request.signal)
    if (request.signal.aborted) return
    searched.value = true
    people.value = result.items
    total.value = result.total
    page.value = offset / 20 + 1
  } catch (error) {
    if (!request.signal.aborted) errorKey.value = identityErrorKey(error)
  } finally {
    if (!request.signal.aborted) loading.value = false
  }
}
const changePage = (value: number): void => {
  void search((value - 1) * 20)
}
const clearSearch = (): void => {
  controller?.abort()
  loading.value = false
  searched.value = false
  errorKey.value = ''
  people.value = []
  total.value = 0
}
watch(query, () => { if (props.searchOnly) clearSearch() }, { flush: 'sync' })
watch(
  () => props.slug,
  () => {
    query.value = ''
    clearSearch()
    if (!props.searchOnly) void search()
  },
  { immediate: true },
)
onUnmounted(() => controller?.abort())
</script>

<style scoped>
.person-search {
  display: flex;
  gap: 8px;
}
.person-results {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin: 12px 0;
  max-height: 22rem;
  overflow-y: auto;
  padding: 0;
  list-style: none;
}
.person-results button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 4px 10px;
  width: 100%;
  padding: 12px;
  border: 0;
  border-bottom: 1px solid var(--color-border-2);
  background: var(--color-bg-2);
  color: var(--color-text-1);
  text-align: left;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.person-results button[aria-pressed='true'] {
  box-shadow: inset 3px 0 rgb(var(--primary-6));
  background: var(--color-primary-light-1);
}
.person-results button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.person-results button:focus-visible { outline: 2px solid rgb(var(--primary-6)); outline-offset: -2px; }
.person-results button:hover:not(:disabled) { background: var(--color-fill-1); }
.person-reference, .person-email { grid-column: 1 / -1; font-size: 13px; }
.person-results small, .person-reference { color: var(--color-text-2); }
.account-state { background: var(--color-fill-2); border-radius: 5px; padding: 2px 6px; align-self: start; max-width: 12em; }
.person-results button[aria-pressed='true']:disabled { opacity: 1; }
.person-results button[aria-pressed='true'] .account-state { color: var(--ws-accent); }
.person-reference { overflow-wrap: anywhere; }
.person-search :deep(.arco-input-wrapper) { min-width: 0; }
</style>
