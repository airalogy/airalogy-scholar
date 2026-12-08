<template>
  <div class="scholar-workspace">
    <main class="ws-container">
      <nav class="ws-crumbs" :aria-label="t('workspace.breadcrumb')">
        <router-link to="/reviews">← {{ t('governance.myReviews') }}</router-link>
      </nav>
      <OutputClaimsPanel :slug="slug" />
    </main>
  </div>
</template>
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import OutputClaimsPanel from '@/components/OutputClaimsPanel.vue'
import { getCurrentPublicConfig } from '@/composables/usePublicConfig'
import '@/theme/workspace.css'
const { t } = useI18n(),
  slug = getCurrentPublicConfig().institution.slug
</script>
