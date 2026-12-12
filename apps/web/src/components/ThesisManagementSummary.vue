<template>
  <aside v-if="summary && canManage" class="thesis-summary" :aria-label="$t('paperLibrary.managementSummary')">
    <div>
      <strong>{{ $t('paperLibrary.managementSummary') }}</strong>
      <dl>
        <div v-for="key in metrics" :key="key">
          <dt>{{ $t('paperLibrary.metrics.' + key) }}</dt>
          <dd>{{ $n(summary[key]) }}</dd>
        </div>
      </dl>
      <p>{{ $t('paperLibrary.managementHint') }}</p>
    </div>
    <router-link v-if="summary.imported_drafts" to="/admin/theses?queue=imported">
      {{ $t('paperLibrary.openImportedDrafts') }} <span aria-hidden="true">→</span>
    </router-link>
    <router-link v-else to="/admin/theses">
      {{ $t('degreeTheses.adminTitle') }} <span aria-hidden="true">→</span>
    </router-link>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAuth } from '@/composables/useAuth'
import { getThesisManagementSummary, type ThesisManagementSummary } from '@/api/theses'

const { token, adminAccess } = useAuth()
const canManage = computed(() => Boolean(token.value && adminAccess.value?.manage_institutions))
const summary = ref<ThesisManagementSummary | null>(null)
const metrics = ['total', 'imported_drafts', 'needs_attention', 'pending_review', 'collected', 'published'] as const

watch([canManage, token], async ([allowed], _, onCleanup) => {
  summary.value = null
  if (!allowed) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const result = await getThesisManagementSummary(controller.signal)
    if (!controller.signal.aborted) summary.value = result
  } catch {
    // Optional, private information. Never turn a failed count into zero.
  }
}, { immediate: true })
</script>

<style scoped>
.thesis-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 18px;
  margin-bottom: 16px;
  padding: 14px 18px;
  border-radius: 10px;
  background: var(--scholar-primary-light);
  color: var(--scholar-text-2);
  font-size: 14px;
  line-height: 1.5;
}
.thesis-summary strong { color: var(--scholar-text-1); }
dl { display: flex; flex-wrap: wrap; gap: 4px 22px; margin: 6px 0; }
dl div { display: flex; align-items: baseline; gap: 6px; }
dd { margin: 0; color: var(--scholar-primary); font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; }
p { margin: 0; font-size: 13px; }
a { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; color: var(--scholar-primary); font-weight: 600; text-decoration: none; }
a:hover { text-decoration: underline; }
@media (max-width: 620px) {
  dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; }
  dl div { flex-wrap: wrap; gap: 0 6px; }
}
</style>
