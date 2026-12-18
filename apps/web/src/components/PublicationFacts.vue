<template>
  <div class="publication-facts">
    <div v-if="paper.authors.length" class="publication-authors">
      <template v-for="(a, i) in shown" :key="a.id">
        <span v-if="i">{{ a.order > shown[i-1].order + 1 ? ', …, ' : ', ' }}</span>
        <router-link
          v-if="a.scholar_id"
          :to="'/scholars/' + encodeURIComponent(a.scholar_id)"
          :class="{ current: a.scholar_id === scholarId }"
          :aria-label="a.scholar_id === scholarId ? t('publication.currentScholar', { name: a.name }) : undefined"
        >{{ a.name }}</router-link>
        <span v-else>{{ a.name }}</span>
      </template>
      <button v-if="short.length < paper.authors.length" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? t('publication.collapse') : t('publication.expand', { n: paper.authors.length }) }}
      </button>
      <span v-if="!verified" class="missing">{{ t('publication.unverified') }}</span>
    </div>
    <div class="publication-source">
      <strong v-if="paper.publish_year">{{ paper.publish_year }}</strong>
      <span v-if="venue">{{ venue }}</span>
      <span v-if="locator">{{ locator }}</span>
      <span v-if="!paper.publish_year || !venue" class="missing">{{ t('publication.incomplete') }}</span>
    </div>
    <div v-if="paper.doi || canCite(paper)" class="publication-tools">
      <span v-if="paper.doi">DOI: {{ paper.doi }}</span>
      <details v-if="canCite(paper)">
        <summary>{{ t('publication.cite') }}</summary>
        <p>{{ formatted }}</p>
        <button type="button" @click="copy">{{ t('publication.copy') }}</button>
        <button type="button" @click="download">{{ t('publication.export') }}</button>
        <span role="status">{{ result }}</span>
      </details>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Publication } from '@/api/papers'
import { bibliographyTex, canCite, citationText, publicationLocator, publicationVenue, visibleByline } from '@/utils/publication'

const props = defineProps<{ paper: Publication; scholarId?: string }>()
const { t } = useI18n()
const expanded = ref(false)
const result = ref('')
const short = computed(() => visibleByline(props.paper.authors, props.scholarId))
const verified = computed(() => props.paper.authors_complete && props.paper.authors.every((a, i) => a.order_verified && a.order === i + 1))
const shown = computed(() => expanded.value ? props.paper.authors : short.value)
const venue = computed(() => publicationVenue(props.paper))
const locator = computed(() => publicationLocator(props.paper))
const formatted = computed(() => citationText(props.paper))
watch(() => props.paper.id, () => { expanded.value = false; result.value = '' })
const copy = async (): Promise<void> => {
  try {
    await navigator.clipboard.writeText(formatted.value)
    result.value = t('publication.copied')
  } catch {
    result.value = t('publication.manual')
  }
}
const download = (): void => {
  const url = URL.createObjectURL(new Blob([bibliographyTex(props.paper)], { type: 'application/x-bibtex;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'scholar-' + props.paper.id + '.bib'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<style scoped>
.publication-facts { font-size: 14px; line-height: 1.6; color: var(--scholar-text-2); overflow-wrap: anywhere; }
.publication-source, .publication-tools { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 12px; margin-top: 6px; }
.publication-source { color: var(--scholar-text-1); font-weight: 500; }
.publication-source strong { font-weight: 650; }
.publication-authors { margin-top: 4px; }
.publication-authors a { display: inline-block; max-width: 100%; }
.publication-authors .current {
  padding-inline: 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--scholar-primary) 10%, transparent);
  color: var(--scholar-primary);
  font-weight: 700;
  text-decoration: none;
}
.publication-authors .current:hover { text-decoration: underline; }
.publication-authors a:focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 2px; }
.publication-tools, .missing { color: var(--scholar-text-desc); font-size: 13px; }
.publication-authors .missing, button { margin-left: 8px; }
summary, a, button { cursor: pointer; color: var(--scholar-primary); font: inherit; }
a { text-decoration: underline; text-underline-offset: 3px; }
button { border: 0; padding: 2px; background: none; }
details[open] { width: 100%; }
details p { margin: 6px 0; background: var(--color-fill-1); padding: 10px; user-select: all; }
</style>
