<template>
  <PaperInfoCard :to="'/papers/' + paper.id" :paper-id="paper.id" :preview="preview"
    :title="paper.title" :byline="[]" :abstract="compact ? null : paper.abstract"
    :details="compact ? [] : details" :keywords="compact ? [] : paper.keywords?.slice(0, 5) ?? []">
    <template #facts>
      <PublicationFacts :paper="paper" :scholar-id="scholarId" />
    </template>
    <template #action>
      <PaperBookmarkButton compact :paper-id="paper.id" :saved="saved.get(paper.id) ?? false" @change="setBookmark" />
    </template>
  </PaperInfoCard>
</template>

<script setup lang="ts">
import type { Publication, PaperResponse } from '@/api/papers'
import { usePaperBookmarks } from '@/composables/usePaperBookmarks'
import PaperInfoCard from './PaperInfoCard.vue'
import PublicationFacts from './PublicationFacts.vue'
import PaperBookmarkButton from './PaperBookmarkButton.vue'

const props = withDefaults(defineProps<{
  paper: Publication & Partial<Pick<PaperResponse, 'abstract' | 'keywords'>>
  scholarId?: string
  compact?: boolean
  preview?: boolean
  details?: string[]
}>(), { details: () => [] })
const saved = usePaperBookmarks(props.paper.id)
const setBookmark = (value: boolean): void => {
  saved.set(props.paper.id, value)
}
</script>
