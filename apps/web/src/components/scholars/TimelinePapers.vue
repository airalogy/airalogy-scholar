<template>
  <details v-if="papers.length" class="timeline-sources" :data-period="period">
    <summary>
      <IconDown aria-hidden="true" />
      <span class="expand">{{ t('scholarDetail.expandPapers') }}</span>
      <span class="collapse">{{ t('scholarDetail.collapsePapers') }}</span>
    </summary>
    <ul>
      <li v-for="item in papers" :key="item.key">
        <component
          :is="item.id ? RouterLink : 'div'"
          :to="item.id ? '/papers/' + item.id : undefined"
          :data-paper-id="item.id"
          :target="item.id && preview ? '_blank' : undefined"
          :rel="item.id && preview ? 'noopener' : undefined"
          class="source-row"
        >
          <time>{{ item.year }}</time>
          <span class="source-body">
            <span class="source-title">{{ item.title }}</span>
            <span v-if="item.publication" class="source-publication">{{ item.publication }}</span>
          </span>
          <IconRight v-if="item.id" aria-hidden="true" />
        </component>
      </li>
    </ul>
  </details>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { IconDown, IconRight } from '@arco-design/web-vue/es/icon'
import type { ScholarResearchSourcePaper } from '@/api/scholars'
import { publicationLocator, publicationVenue } from '@/utils/publication'

const props = defineProps<{ sources: ScholarResearchSourcePaper[]; period: string; preview?: boolean }>()
const { t } = useI18n()
const papers = computed(() => props.sources.map((paper, index) => {
  const id = paper.paper_id
  return {
    key: id || 'snapshot-' + index,
    id,
    year: paper.year,
    title: paper.title,
    publication: [publicationVenue(paper), publicationLocator(paper)].filter(Boolean).join(' · '),
  }
}))
</script>

<style scoped>
.timeline-sources { margin-top: 8px; container-type: inline-size; }
summary {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 38px;
  cursor: pointer;
  color: var(--scholar-primary);
  font-size: 14px;
  font-weight: 600;
  list-style: none;
  border-radius: 5px;
}
summary::-webkit-details-marker { display: none; }
details[open] .expand, details:not([open]) .collapse { display: none; }
summary svg { font-size: 13px; }
details[open] summary svg { transform: rotate(180deg); }
ul { list-style: none; margin: 4px 0 0; padding: 0; border-block: 1px solid var(--scholar-divider); }
li + li { border-top: 1px solid var(--scholar-divider); }
.source-row {
  display: grid;
  grid-template-columns: 4ch minmax(0, 1fr) 14px;
  align-items: baseline;
  column-gap: 14px;
  padding: 13px 6px;
  color: var(--scholar-text-1);
  font-size: 14px;
  line-height: 1.55;
  text-decoration: none;
}
time { color: var(--scholar-text-2); font-variant-numeric: tabular-nums; }
.source-body { display: grid; gap: 4px; overflow-wrap: anywhere; }
.source-title { font-weight: 500; }
a .source-title { color: var(--scholar-primary); }
.source-publication { color: var(--scholar-text-2); font-size: 13px; }
.source-row svg { color: var(--scholar-text-desc); align-self: center; }
a:hover { background: var(--scholar-primary-light); }
a:hover .source-title, summary:hover { text-decoration: underline; text-underline-offset: 3px; }
:is(a, summary):focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 2px; }
@container (max-width: 400px) {
  .source-row { padding-inline: 0; column-gap: 8px; }
}
</style>
