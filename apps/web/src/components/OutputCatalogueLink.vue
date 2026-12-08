<template>
  <router-link
    v-if="enabled"
    class="catalogue-link"
    :to="{ name: 'OutputCatalogue', params: { slug } }"
    >{{ t('outputs.siteCatalogue') }} →</router-link
  >
</template>
<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { outputsGet } from '@/api/outputClaims'
const props = defineProps<{ slug: string }>(),
  { t } = useI18n(),
  enabled = ref(false)
watch(
  () => props.slug,
  async (slug, _, cleanup) => {
    enabled.value = false
    if (!slug) return
    const ctrl = new AbortController()
    cleanup(() => ctrl.abort())
    try {
      const r = await outputsGet<{ enabled: boolean }>(slug, '/catalogue/status', {}, ctrl.signal)
      if (!ctrl.signal.aborted) enabled.value = r.enabled
    } catch {
      /* Discovery is optional; the paper library remains available. */
    }
  },
  { immediate: true },
)
</script>
<style scoped>
.catalogue-link {
  display: inline-block;
  margin: 0.4rem 0 0.8rem;
  color: var(--scholar-primary);
}
.catalogue-link:hover {
  text-decoration: underline;
}
</style>
