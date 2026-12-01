<template>
  <div class="review-progress-page">
    <div class="progress-container">
      <nav class="progress-crumb" :aria-label="$t('workspace.breadcrumb')">
        <router-link to="/reviews">← {{ $t('governance.myReviews') }}</router-link>
      </nav>
      <ReviewProgressPanel class="progress-card" :case-id="caseId" />
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import ReviewProgressPanel from '@/components/ReviewProgressPanel.vue'
const route = useRoute()
const caseId = computed(() => String(route.params.caseId))
</script>
<style scoped>
.review-progress-page { min-height: 100%; background: #f7f9fc; }
.progress-container { max-width: 1190px; min-width: 0; margin: auto; padding: clamp(16px, 3vw, 36px); }
.progress-crumb { margin-bottom: 16px; color: var(--scholar-primary); font-size: 14px; }
.progress-crumb a:hover { text-decoration: underline; }
.progress-card { padding: clamp(14px, 2vw, 24px); background: white; border: 1px solid var(--scholar-divider); border-radius: var(--scholar-radius-md); }
</style>
