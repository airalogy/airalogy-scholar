<template>
  <dl class="record-facts">
    <div v-for="key in fields" :key="key">
      <dt>{{ $t('recordState.' + key) }}</dt>
      <dd>{{ $t((key === 'review' ? 'degreeTheses.status.' : 'recordState.') + state[key]) }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import type { RecordState } from '@/api/record-state'

defineProps<{ state: RecordState }>()
const fields = ['source', 'collection', 'review', 'publication'] as const
</script>

<style scoped>
.record-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 116px), 1fr));
  width: 100%;
  gap: 12px 16px;
  padding: 14px 16px;
  box-sizing: border-box;
  margin: 12px 0;
  border-radius: 10px;
  background: var(--scholar-primary-light);
  overflow-wrap: anywhere;
  line-height: 1.5;
}
.record-facts dt { color: var(--scholar-text-secondary); font-size: 12px; }
.record-facts dd { margin: 3px 0 0; color: var(--scholar-text-primary); font-size: 14px; font-weight: 600; }
</style>
