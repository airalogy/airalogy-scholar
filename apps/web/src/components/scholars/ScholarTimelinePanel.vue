<template>
  <div class="scholar-timeline">
    <p v-if="periods.length || groups.length" class="timeline-note">{{ t('scholarDetail.timelineDisclaimer') }}</p>
    <ol v-if="periods.length" ref="timeline" class="periods" @click.capture="rememberReadingPosition">
      <li v-for="period in periods" :key="periodKey(period)">
        <header>
          <h3>{{ period.period_start_year === period.period_end_year ? period.period_start_year : t('scholarDetail.periodLabel', { start: period.period_start_year, end: period.period_end_year }) }}</h3>
          <span v-if="period.paper_count">{{ t('scholarDetail.paperCountLabel', { count: period.paper_count }) }}</span>
          <span v-else>{{ t('scholarDetail.noVisiblePapers') }}</span>
        </header>
        <p>{{ period.focus_summary }}</p>
        <TimelinePapers :scholar-id="scholar.id" :period="periodKey(period)" :sources="period.source_papers"
          :initially-open="reopened.has(periodKey(period))" />
      </li>
    </ol>
    <section v-for="group in groups" :key="group.phase + group.label" class="legacy-group">
      <h3>{{ group.label }}</h3>
      <ol class="periods">
        <li v-for="year in group.years" :key="year.year">
          <h4>{{ year.year }}</h4>
          <p v-for="item in year.items" :key="item.title + item.description">
            <strong>{{ item.title }}</strong> {{ item.description }}
          </p>
        </li>
      </ol>
    </section>
    <section v-if="canGenerate" class="scholar-generation-section">
      <div class="scholar-generation-head">
        <div>
          <h3 class="scholar-generation-title">
            {{ $t('scholarTimeline.generatorTitle') }}
          </h3>
          <p class="scholar-generation-description">{{ timelineGenerationDescription }}</p>
        </div>
        <button
          type="button"
          class="scholar-generation-button"
          :disabled="isCreatingGeneration || isGenerationActive"
          @click="handleCreateGeneration"
        >
          {{ isCreatingGeneration ? $t('common.loading') : timelineGenerationButtonLabel }}
        </button>
      </div>

      <p v-if="timelineGeneration?.reused" class="scholar-generation-cache-note">
        {{ $t('scholarTimeline.cacheReused') }}
      </p>
      <ScholarTimelineGeneration
        v-if="timelineGeneration"
        class="scholar-generation-preview"
        :generation="timelineGeneration"
        :title="$t('scholarTimeline.previewTitle')"
        :eyebrow="$t('scholarTimeline.previewWarning')"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Message } from '@arco-design/web-vue'
import { createTimelineGeneration, getTimelineGeneration, type ScholarResponse, type ScholarResearchPeriod, type TimelineGeneration } from '@/api/scholars'
import { useAuth } from '@/composables/useAuth'
import { usePublicConfig } from '@/composables/usePublicConfig'
import { getTimelinePollingDelay, isActiveTimelineGeneration, newestPeriodsFirst } from '@/utils/scholarTimeline'
import TimelinePapers from './TimelinePapers.vue'
import ScholarTimelineGeneration from './ScholarTimelineGeneration.vue'

const props = defineProps<{ scholar: ScholarResponse; canGenerate: boolean }>()
const { t } = useI18n()
const { canAccessAdmin } = useAuth()
const { scholarTimeline } = usePublicConfig()
const periods = computed(() => newestPeriodsFirst(props.scholar.research_timeline))
const groups = computed(() => props.scholar.achievements.filter(
  group => !periods.value.length || group.label !== '代表成果',
))
const timeline = ref<HTMLOListElement | null>(null)
const periodKey = (period: ScholarResearchPeriod): string => period.period_start_year + ':' + period.period_end_year
const saved = window.history.state?.returnToTimeline
const reopened = new Set<string>(saved?.scholar === props.scholar.id && Array.isArray(saved.open) ? saved.open : [])

// Store UI state on this history entry only. Never persist the scholar's paper data.
const rememberReadingPosition = (event: MouseEvent): void => {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-paper-id]') : null
  const root = timeline.value
  if (!root || !link) return
  const open = Array.from(root.querySelectorAll<HTMLDetailsElement>('details[data-period][open]'), item => item.dataset.period)
  const scroll = root.closest('.app-main')?.scrollTop ?? 0
  const returnToTimeline = { scholar: props.scholar.id, open, scroll, paper: link.dataset.paperId }
  window.history.replaceState({ ...window.history.state, returnToTimeline }, '')
}

onMounted(() => {
  const root = timeline.value
  if (!root || !reopened.size) return
  window.history.replaceState({ ...window.history.state, returnToTimeline: null }, '')
  const link = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[data-paper-id]'))
    .find(item => item.dataset.paperId === saved.paper)
  link?.focus({ preventScroll: true })
  const scroller = root.closest('.app-main')
  if (scroller && Number.isFinite(saved.scroll)) scroller.scrollTop = saved.scroll
})

let disposed = false
const timelineGeneration = ref<TimelineGeneration | null>(null)
const isCreatingGeneration = ref(false)
let timelinePollTimer: ReturnType<typeof setTimeout> | null = null
let timelinePollController: AbortController | null = null

const timelineGenerationMode = computed(() => scholarTimeline.value.generationMode)
const isGenerationActive = computed(() => {
  return isActiveTimelineGeneration(timelineGeneration.value)
})
const timelineGenerationButtonLabel = computed(() => {
  if (timelineGenerationMode.value === 'request_only' && !canAccessAdmin.value) {
    return t('scholarTimeline.requestUpdate')
  }
  if (timelineGenerationMode.value === 'preview' && !canAccessAdmin.value) {
    return t('scholarTimeline.generatePreview')
  }
  return t('scholarTimeline.adminGenerate')
})
const timelineGenerationDescription = computed(() => {
  return t(`scholarTimeline.modeDescription.${timelineGenerationMode.value}`)
})

const clearTimelinePolling = (): void => {
  if (timelinePollTimer) {
    clearTimeout(timelinePollTimer)
    timelinePollTimer = null
  }
  timelinePollController?.abort()
  timelinePollController = null
}

const pollTimelineGeneration = async (): Promise<void> => {
  if (disposed || !timelineGeneration.value) {
    return
  }

  timelinePollController?.abort()
  const controller = new AbortController()
  timelinePollController = controller
  try {
    const generation = await getTimelineGeneration(
      props.scholar.id,
      timelineGeneration.value.id,
      controller.signal,
    )
    if (controller.signal.aborted) return
    timelineGeneration.value = generation
    const pollDelay = getTimelinePollingDelay(generation.status)
    if (pollDelay !== null) {
      timelinePollTimer = setTimeout(() => void pollTimelineGeneration(), pollDelay)
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      Message.error(error instanceof Error ? error.message : t('scholarTimeline.loadFailed'))
    }
  }
}

const createRequestKey = (): string => {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `timeline-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

const handleCreateGeneration = async (): Promise<void> => {
  if (disposed || isCreatingGeneration.value) {
    return
  }
  isCreatingGeneration.value = true
  clearTimelinePolling()
  try {
    const generation = await createTimelineGeneration(
      props.scholar.id,
      createRequestKey(),
      false,
    )
    if (disposed) return
    timelineGeneration.value = generation
    if (generation.status === 'requested') {
      Message.success(t('scholarTimeline.requestSubmitted'))
    } else if (generation.reused) {
      Message.success(t('scholarTimeline.cacheReused'))
    } else {
      Message.success(t('scholarTimeline.generationQueued'))
    }
    const pollDelay = getTimelinePollingDelay(generation.status)
    if (pollDelay !== null) {
      timelinePollTimer = setTimeout(() => void pollTimelineGeneration(), pollDelay)
    }
  } catch (error) {
    if (disposed) return
    Message.error(error instanceof Error ? error.message : t('scholarTimeline.createFailed'))
  } finally {
    isCreatingGeneration.value = false
  }
}

onBeforeUnmount(() => {
  disposed = true
  clearTimelinePolling()
})
</script>

<style scoped>
.scholar-timeline { line-height: 1.8; color: var(--scholar-text-2); overflow-wrap: anywhere; }
.timeline-note { margin: 0 0 24px; color: var(--scholar-text-2); background: var(--scholar-primary-light); padding: 12px 16px; border-radius: 10px; font-size: 14px; }
.periods { list-style: none; margin: 0; padding: 0 0 0 6px; }
.periods > li { position: relative; padding: 0 0 30px 24px; border-left: 2px solid var(--scholar-divider); }
.periods > li:last-child { border-left-color: transparent; padding-bottom: 0; }
.periods > li::before { content: ''; position: absolute; top: 8px; left: -6px; width: 10px; height: 10px; border-radius: 50%; background: var(--scholar-primary); box-shadow: 0 0 0 4px white; }
header, .scholar-generation-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; }
header span { font-size: 14px; color: var(--scholar-text-desc); }
h3, h4 { color: var(--scholar-primary); font-size: 17px; margin: 0; line-height: 1.5; }
.periods p { margin: 8px 0; white-space: pre-line; }
.legacy-group, .scholar-generation-preview { margin-top: 22px; }
.legacy-group h3 { margin-bottom: 16px; color: var(--scholar-text-1); }
.scholar-generation-section:not(:first-child) { border-top: 1px solid var(--scholar-divider); padding-top: 24px; margin-top: 28px; }
.scholar-generation-head > div { flex: 1 1 280px; }
.scholar-generation-description, .scholar-generation-cache-note { font-size: 14px; margin: 6px 0; }
.scholar-generation-button { padding: 9px 16px; border-radius: 8px; background: var(--scholar-primary); border: 0; color: white; cursor: pointer; }
.scholar-generation-button:disabled { opacity: .55; cursor: not-allowed; }
</style>
