<template>
  <div class="identity-person-picker">
    <div class="person-search" @keydown.enter.prevent.stop="search(0)">
      <a-input
        v-model="query"
        :input-attrs="{ 'aria-label': $t('identity.searchPeople') }"
        :placeholder="$t('identity.searchPeople')"
        :max-length="100"
        :disabled="disabled"
      />
      <a-button html-type="button" @click="search(0)" :loading="loading" :disabled="disabled">{{
        $t('common.search')
      }}</a-button>
    </div>
    <p v-if="errorKey" role="alert">{{ $t(errorKey) }}</p>
    <ul class="person-results">
      <li v-for="person in people" :key="person.id">
        <button
          type="button"
          :disabled="disabled || (!allowInactive && !person.is_active) || (requireAccount && !person.userId)"
          :aria-pressed="selectedId === person.id"
          @click="$emit('select', person)"
        >
          <strong>{{ person.name }}</strong>
          <small class="account-state">{{ person.userId ? $t('identity.linkedAccount') : $t('identity.noAccount') }}</small>
          <span class="person-reference">{{ isMigrationId(person.internalId) ? $t('memberDesk.pendingId') : $t('identity.primaryId') + '：' + person.internalId }}</span>
          <small v-if="person.email" class="person-email">{{ person.email }}</small>
        </button>
      </li>
    </ul>
    <p v-if="!loading && !people.length">{{ $t('identity.noPeople') }}</p>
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
  requireAccount?: boolean
  disabled?: boolean
  allowInactive?: boolean
}>()
defineEmits<{ select: [person: IdentityPerson] }>()
const query = ref('')
const people = ref<IdentityPerson[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const errorKey = ref('')
let controller: AbortController | undefined
const search = async (offset = 0): Promise<void> => {
  controller?.abort()
  const request = new AbortController()
  controller = request
  loading.value = true
  errorKey.value = ''
  try {
    const result = await listIdentityPeople(props.slug, query.value, offset, request.signal)
    if (request.signal.aborted) return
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
watch(
  () => props.slug,
  () => {
    query.value = ''
    void search()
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
.account-state { background: var(--color-fill-2); border-radius: 5px; padding: 2px 6px; align-self: start; }
.person-search :deep(.arco-input-wrapper) { min-width: 0; }
</style>
