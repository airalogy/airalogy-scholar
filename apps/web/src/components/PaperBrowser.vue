<template>
  <div ref="root" class="paper-browser">
    <form role="search" :aria-label="$t('paperLibrary.publications')" @submit.prevent="applyFilters">
      <div class="papers-search-row">
        <input v-model="queryText" class="papers-search-input" type="search"
          :placeholder="$t('papersPage.searchPlaceholder')" :aria-label="$t('papersPage.searchPlaceholder')"
        />
        <button type="submit" class="search-btn">{{ $t('common.search') }}</button>
        <button type="button" class="filter-toggle" :aria-expanded="filtersExpanded" aria-controls="publication-filters" @click="filtersExpanded = !filtersExpanded">
          {{ $t('paperLibrary.filters') }}<span v-if="filterCount"> ({{ filterCount }})</span>
          <span aria-hidden="true">{{ filtersExpanded ? '−' : '+' }}</span>
        </button>
        <button v-if="canReset" type="button" class="reset-btn" @click="resetFilters">{{ $t('papersPage.resetFilters') }}</button>
      </div>
      <div v-if="filtersExpanded" id="publication-filters" class="papers-filter-grid">
        <a-select
          v-model="selectedAuthorId"
          class="papers-filter-control"
          :placeholder="$t('papersPage.authorFilterPlaceholder')"
          :aria-label="$t('papersPage.authorFilterPlaceholder')"
          allow-clear
          allow-search
          :filter-option="false"
          :loading="isAuthorLoading"
          @search="handleAuthorSearch"
        >
          <a-option v-for="author in authorOptions" :key="author.id" :value="author.id">
            {{ author.name }}<span class="option-meta"> · {{ $t('papersPage.authorOptionCount', { count: author.paperCount }) }}</span>
          </a-option>
        </a-select>

        <a-select
          v-model="selectedPaperType"
          class="papers-filter-control"
          :placeholder="$t('papersPage.paperTypePlaceholder')"
          :aria-label="$t('papersPage.paperTypePlaceholder')"
          allow-clear
        >
          <a-option v-for="item in paperTypeOptions" :key="item.value" :value="item.value">
            {{ item.label }}
          </a-option>
        </a-select>

        <a-input-number
          v-model="yearFrom"
          class="papers-filter-control"
          :min="1900"
          :max="2100"
          :placeholder="$t('papersPage.yearFromPlaceholder')"
          :aria-label="$t('papersPage.yearFromPlaceholder')"
          hide-button
        />

        <a-input-number
          v-model="yearTo"
          class="papers-filter-control"
          :min="1900"
          :max="2100"
          :placeholder="$t('papersPage.yearToPlaceholder')"
          :aria-label="$t('papersPage.yearToPlaceholder')"
          hide-button
        />

        <button type="submit" class="filter-toggle">{{ $t('paperLibrary.applyFilters') }}</button>
      </div>
    </form>
    <slot />
    <div class="results-toolbar">
      <span v-if="!loadError" role="status" aria-live="polite">{{ isLoading ? $t('common.loading') : $t('papersPage.totalResults', { count: total }) }}</span>
      <label class="sort-control">{{ $t('papersPage.sortPlaceholder') }}
        <select :value="selectedSort" @change="changeSort">
          <option value="published">{{ $t('papersPage.sort.published') }}</option>
          <option value="latest">{{ $t('papersPage.sort.latest') }}</option>
          <option value="citations">{{ $t('papersPage.sort.citations') }}</option>
          <option value="relevance">{{ $t('papersPage.sort.relevance') }}</option>
        </select>
      </label>
    </div>
    <div v-if="isLoading" class="papers-state">{{ $t('common.loading') }}</div>
    <div v-else-if="loadError" class="papers-state" role="alert">
      <p>{{ scholarId ? t('scholarDetail.papersFailed') : loadError }}</p>
      <a-button class="retry" @click="loadPapers">{{ $t('paperLibrary.retry') }}</a-button>
    </div>
    <div v-else-if="!papers.length" class="papers-state">
      <p>{{ scholarId && !filtered ? t('scholarDetail.noPapers') : t('papersPage.empty') }}</p>
      <a-button v-if="canReset || page > 1" @click="resetFilters">{{ $t('papersPage.resetFilters') }}</a-button>
    </div>

    <div v-else class="papers-list">
      <PaperInfoCard v-for="paper in papers" :key="paper.id" :to="`/papers/${paper.id}`"
        :title="paper.title" :byline="[]" :abstract="paper.abstract"
        :details="paperDetails(paper)" :keywords="paper.keywords.slice(0, 5)"
      >
        <template #facts><PublicationFacts :paper="paper" :scholar-id="scholarId" /></template>
        <template #action>
          <PaperBookmarkButton compact :paper-id="paper.id" :saved="bookmarkSet.has(paper.id)"
            @change="setBookmark(paper.id, $event)" />
        </template>
      </PaperInfoCard>
    </div>

    <div v-if="!isLoading && !loadError && total > pageSize" class="papers-pagination">
      <a-pagination
        :total="total"
        :current="page"
        :page-size="pageSize"
        :show-total="!scholarId"
        @change="onPageChange"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PaperBookmarkButton from '@/components/PaperBookmarkButton.vue'
import { useI18n } from 'vue-i18n'
import PaperInfoCard from '@/components/PaperInfoCard.vue'
import {
  listPapers,
  type ListPapersParams,
  type PaperResponse,
} from '@/api/papers'
import { listBookmarks } from '@/api/bookmarks'
import { searchAuthors, type AuthorResponse } from '@/api/authors'
import { useFullText } from '@/composables/useFullText'
import { useAuth } from '@/composables/useAuth'
import { PAPER_TYPE_LABEL_KEYS } from '@/i18n/helpers'
import PublicationFacts from '@/components/PublicationFacts.vue'

type Scope = { scholarId: string } | { resolve: (signal: AbortSignal) => Promise<Partial<ListPapersParams>> }
const props = defineProps<{ scope: Scope }>()
const emit = defineEmits<{ total: [count: number] }>()
const scholarId = computed(() => 'scholarId' in props.scope ? props.scope.scholarId : undefined)
const defaultSort = computed(() => scholarId.value ? 'published' : 'latest')
const root = ref<HTMLElement | null>(null)
const pageSize = 10
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { isLoggedIn, token } = useAuth()

const page = ref(1)
const total = ref(0)
const papers = ref<PaperResponse[]>([])
const bookmarkSet = ref<Set<string>>(new Set())
const authorOptions = ref<AuthorResponse[]>([])
const isLoading = ref(false)
const isAuthorLoading = ref(false)
const loadError = ref('')

const queryText = ref('')
const selectedAuthorId = ref('')
const selectedPaperType = ref<number | undefined>(undefined)
const selectedSort = ref<'published' | 'latest' | 'citations' | 'relevance'>('latest')
const yearFrom = ref<number | undefined>(undefined)
const yearTo = ref<number | undefined>(undefined)
const filtersExpanded = ref(false)
const filterCount = computed(() => [selectedAuthorId.value, selectedPaperType.value, yearFrom.value, yearTo.value].filter((value) => value !== undefined && value !== '').length)

const paperTypeOptions = computed(() => {
  return Object.entries(PAPER_TYPE_LABEL_KEYS).map(([value, key]) => ({
    label: t(key),
    value: Number(value),
  }))
})

const getErrorMessage = (error: unknown, fallback: string): string => {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const response = (error as {
      response?: { data?: { message?: string } }
    }).response
    if (response?.data?.message) {
      return response.data.message
    }
  }

  return error instanceof Error ? error.message : fallback
}

const getPaperTypeLabel = (value: number): string => {
  const key = PAPER_TYPE_LABEL_KEYS[value as keyof typeof PAPER_TYPE_LABEL_KEYS] ?? 'common.paperTypes.other'
  return t(key)
}

const fullTextFor = useFullText()
const paperDetails = (paper: PaperResponse): string[] => [
  paper.paper_type != null ? getPaperTypeLabel(paper.paper_type) : '',
  !scholarId.value ? paper.institutionName || '' : '',
  !scholarId.value ? paper.labName || '' : '',
  paper.citation_count != null ? t('papersPage.citationCount', { count: paper.citation_count }) : '',
  fullTextFor(paper).label,
].filter(Boolean)

const filtered = computed(() => ['q', 'author', 'type', 'from', 'to'].some(key => route.query[key]))
const canReset = computed(() => Boolean(queryText.value.trim() || filterCount.value ||
  filtered.value || selectedSort.value !== defaultSort.value))

const changeSort = (event: Event): void => {
  const sort = (event.target as HTMLSelectElement).value
  if (sort !== 'published' && sort !== 'latest' && sort !== 'citations' && sort !== 'relevance') return
  void router.push({ path: route.path, query: { ...route.query, sort, page: undefined } })
}

const resetFilters = (): void => {
  queryText.value = ''
  selectedAuthorId.value = ''
  selectedPaperType.value = undefined
  selectedSort.value = defaultSort.value
  yearFrom.value = undefined
  yearTo.value = undefined
  page.value = 1
  void updateSearchRoute()
}

const applyFilters = (): void => {
  page.value = 1
  void updateSearchRoute()
}

const onPageChange = (next: number): void => {
  root.value?.scrollIntoView?.({ block: 'start' })
  void router.push({ path: route.path, query: { ...route.query, page: next > 1 ? String(next) : undefined } })
}

const updateSearchRoute = async (): Promise<void> => {
  const query = {
    q: queryText.value.trim() || undefined,
    author: selectedAuthorId.value || undefined,
    type: selectedPaperType.value === undefined ? undefined : String(selectedPaperType.value),
    sort: selectedSort.value === defaultSort.value && !queryText.value.trim() ? undefined : selectedSort.value,
    from: yearFrom.value === undefined ? undefined : String(yearFrom.value),
    to: yearTo.value === undefined ? undefined : String(yearTo.value),
    page: page.value > 1 ? String(page.value) : undefined,
  }
  const target = { path: route.path, query }
  if (router.resolve(target).fullPath === route.fullPath) await loadPapers()
  else await router.push(target)
}

let authorRequestId = 0
const handleAuthorSearch = async (keyword: string): Promise<void> => {
  const currentRequest = ++authorRequestId
  isAuthorLoading.value = true
  try {
    const response = await searchAuthors(keyword.trim() || undefined, 20, 0)
    if (currentRequest === authorRequestId) authorOptions.value = response.items
  } catch {
    if (currentRequest === authorRequestId) authorOptions.value = []
  } finally {
    if (currentRequest === authorRequestId) isAuthorLoading.value = false
  }
}

let pending: AbortController | undefined
let hasTotal = false
onBeforeUnmount(() => {
  pending?.abort()
  authorRequestId++
})

const loadPapers = async (): Promise<void> => {
  pending?.abort()
  pending = new AbortController()
  const { signal } = pending
  isLoading.value = true
  loadError.value = ''

  try {
    const presetParams: Partial<ListPapersParams> = 'scholarId' in props.scope
      ? { scholar_id: props.scope.scholarId, scope: 'public' }
      : await props.scope.resolve(signal)
    if (signal.aborted) return
    const params: ListPapersParams = {
      ...presetParams,
      q: queryText.value.trim() || undefined,
      author_id: selectedAuthorId.value || undefined,
      paper_type: selectedPaperType.value,
      year_from: yearFrom.value,
      year_to: yearTo.value,
      sort: selectedSort.value,
      limit: pageSize,
      offset: (page.value - 1) * pageSize,
    }

    const [paperResponse, bookmarkResponse] = await Promise.all([
      listPapers(params, signal),
      isLoggedIn.value
        ? listBookmarks(100, 0, false).catch(() => ({ items: [], total: 0 }))
        : Promise.resolve({ items: [], total: 0 }),
    ])
    if (signal.aborted) return
    if (page.value > 1 && !paperResponse.items.length && (page.value - 1) * pageSize >= paperResponse.total) {
      await router.replace({ path: route.path, query: { ...route.query, page: undefined } })
      return
    }
    papers.value = paperResponse.items
    total.value = paperResponse.total
    bookmarkSet.value = new Set(bookmarkResponse.items.map((item) => item.paperId))

    // A filtered deep link has no previous unfiltered count for the profile tab.
    if (scholarId.value && !filtered.value) {
      emit('total', total.value)
      hasTotal = true
    } else if (scholarId.value && !hasTotal) {
      void loadUnfilteredTotal(scholarId.value, signal)
    }
  } catch (error) {
    if (signal.aborted) return
    papers.value = []
    total.value = 0
    loadError.value = getErrorMessage(error, t('papersPage.listLoadFailed'))
  } finally {
    if (!signal.aborted) isLoading.value = false
  }
}

const loadUnfilteredTotal = async (id: string, signal: AbortSignal): Promise<void> => {
  try {
    const result = await listPapers({ scholar_id: id, scope: 'public', limit: 1 }, signal)
    if (!signal.aborted) {
      emit('total', result.total)
      hasTotal = true
    }
  } catch {
    // An unavailable count should not hide valid search results.
  }
}

const setBookmark = (paperId: string, saved: boolean): void => {
  if (saved) bookmarkSet.value.add(paperId)
  else bookmarkSet.value.delete(paperId)
}

watch(filtersExpanded, (open) => {
  if (open && !authorOptions.value.length) void handleAuthorSearch('')
})

watch(token, () => {
  bookmarkSet.value = new Set()
  papers.value = []
  total.value = 0
  hasTotal = false
  if (!scholarId.value) void loadPapers()
})

watch(
  () => scholarId.value ? JSON.stringify({ ...route.query, tab: undefined }) : route.fullPath,
  () => {
    if (scholarId.value ? route.params.id !== scholarId.value
      : !['Papers', 'InstitutionCollegePapers', 'LabPapers'].includes(String(route.name))) return
    const numberQuery = (key: string, min: number, max: number): number | undefined => {
      const value = typeof route.query[key] === 'string' && route.query[key].trim() ? Number(route.query[key]) : NaN
      return Number.isInteger(value) && value >= min && value <= max ? value : undefined
    }
    page.value = numberQuery('page', 1, 100000) ?? 1
    queryText.value = typeof route.query.q === 'string' ? route.query.q : ''
    selectedAuthorId.value = typeof route.query.author === 'string' ? route.query.author : ''
    selectedPaperType.value = numberQuery('type', 0, 6)
    selectedSort.value = route.query.sort === 'published' || route.query.sort === 'citations' || route.query.sort === 'latest' || route.query.sort === 'relevance'
      ? route.query.sort : queryText.value.trim() ? 'relevance' : defaultSort.value
    yearFrom.value = numberQuery('from', 1900, 2100)
    yearTo.value = numberQuery('to', 1900, 2100)
    if (filterCount.value) filtersExpanded.value = true
    void loadPapers()
  },
  { immediate: true },
)
</script>

<style scoped>
.paper-browser { min-width: 0; container-type: inline-size; scroll-margin-top: 16px; }
.papers-search-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.papers-search-input, .sort-control select { min-width: 0; box-sizing: border-box; background: white; color: var(--scholar-text-1); border: 1px solid var(--scholar-border-input); border-radius: 8px; font: inherit; }
.papers-search-input { flex: 1 1 220px; height: 44px; padding: 0 12px; }
.search-btn, .filter-toggle, .reset-btn { box-sizing: border-box; min-height: 44px; border: 1px solid var(--scholar-border-input); border-radius: 8px; padding: 0 14px; color: var(--scholar-text-2); background: white; font: inherit; cursor: pointer; }
.search-btn { background: var(--scholar-primary); border-color: var(--scholar-primary); color: white; font-weight: 600; }
.filter-toggle span[aria-hidden] { margin-left: 5px; }
.filter-toggle[aria-expanded="true"] { border-color: var(--scholar-primary); color: var(--scholar-primary); }
.reset-btn { border-color: transparent; background: transparent; color: var(--scholar-primary); }
.papers-filter-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); align-items: center; gap: 8px; margin-top: 8px; padding: 12px; border-radius: 8px; background: var(--scholar-bg-sidebar); }
.papers-filter-control { width: 100%; min-width: 0; min-height: 44px; }
.papers-filter-control :deep(.arco-input-wrapper) { min-height: 44px; }
.option-meta { color: var(--scholar-text-desc); }
.results-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; margin-top: 10px; color: var(--scholar-text-2); font-size: 13px; }
.sort-control { display: inline-flex; align-items: center; gap: 6px; }
.sort-control select { min-height: 44px; border-color: transparent; color: var(--scholar-primary); cursor: pointer; }
.papers-pagination { display: flex; justify-content: center; margin-top: 18px; }
.papers-state { padding: 32px 12px; border-top: 1px solid var(--scholar-divider); text-align: center; color: var(--scholar-text-2); }
:where(input, button, summary, select, a):focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 2px; }
.papers-pagination :deep(.arco-pagination) { max-width: 100%; flex-wrap: wrap; justify-content: center; row-gap: 4px; }
@container (max-width: 520px) {
  .papers-search-input { flex-basis: 100%; }
  .papers-filter-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .papers-filter-grid .filter-toggle { grid-column: 1 / -1; }
  .search-btn, .filter-toggle, .reset-btn { flex: 1 1 auto; padding-inline: 10px; }
}
</style>
