<template>
  <router-link class="ws-tool" to="/reviews/output-claims"
    >{{ t('outputs.title')
    }}<small v-if="summary.invited || summary.verified">{{
      t('outputs.inboxNotice', summary)
    }}</small></router-link
  >
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { outputsGet } from '@/api/outputClaims'
import { getCurrentPublicConfig } from '@/composables/usePublicConfig'
const { t } = useI18n(),
  ctrl = new AbortController(),
  summary = ref({ invited: 0, verified: 0 })
onMounted(async () => {
  try {
    summary.value = await outputsGet(
      getCurrentPublicConfig().institution.slug,
      '/inbox-summary',
      {},
      ctrl.signal,
    )
  } catch {
    /* Keep the link usable when the optional summary is unavailable. */
  }
})
onUnmounted(() => ctrl.abort())
</script>
