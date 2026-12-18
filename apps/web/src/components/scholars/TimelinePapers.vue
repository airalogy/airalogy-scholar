<template>
  <details v-if="papers.length" class="timeline-sources" :data-period="period"
    :open="initiallyOpen" @toggle.self="rendered = true">
    <summary>
      <IconDown aria-hidden="true" />
      <span class="expand">{{ t('scholarDetail.expandPapers') }}</span>
      <span class="collapse">{{ t('scholarDetail.collapsePapers') }}</span>
    </summary>
    <template v-if="rendered">
      <PaperRecord v-for="paper in papers" :key="paper.id" :paper="paper"
        :scholar-id="scholarId" compact :preview="preview" />
    </template>
  </details>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import PaperRecord from '@/components/PaperRecord.vue'
import type { Publication } from '@/api/papers'
import { useI18n } from 'vue-i18n'
import { IconDown } from '@arco-design/web-vue/es/icon'
import type { ScholarResearchSourcePaper } from '@/api/scholars'

const props = defineProps<{
  sources: ScholarResearchSourcePaper[]
  scholarId: string
  period: string
  preview?: boolean
  initiallyOpen?: boolean
}>()
const rendered = ref(props.initiallyOpen ?? false)
const { t } = useI18n()
const papers = computed<Publication[]>(() => props.sources.flatMap(paper => paper.paper_id ? [{
  ...paper,
  id: paper.paper_id,
  publish_year: paper.publish_year === undefined ? paper.year : paper.publish_year,
  authors: paper.authors ?? [],
  paper_type: paper.paper_type ?? null,
  journal_name: paper.journal_name ?? null,
  pages: paper.pages ?? null,
}] : []).sort((a, b) => (b.publish_year ?? 0) - (a.publish_year ?? 0)))
</script>

<style scoped>
.timeline-sources { margin-top: 8px; }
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
summary:hover { text-decoration: underline; text-underline-offset: 3px; }
summary:focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 2px; }
</style>
