<template>
  <div ref="page" class="paper-detail-page">
    <div v-if="isLoading" class="detail-loading">{{ $t('common.loading') }}</div>

    <template v-else-if="paper">
      <div class="paper-detail-main">
        <div class="paper-detail-main-scroll" :class="{ 'paper-detail-main-scroll--reading': showPdfViewer }">
          <!-- 阅读模式：PDF 全宽 -->
          <div v-if="showPdfViewer && paperPreviewUrl" class="reading-mode">
            <div class="reader-tools">
              <button ref="closeReader" class="reading-mode-close" type="button" @click="showPdfViewer = false">
                <IconLeft aria-hidden="true" />{{ t('paperDetail.closeReadingMode') }}
              </button>
              <button v-if="features.aiChat" class="chat-btn" type="button" aria-controls="paper-chat"
                :aria-expanded="chatVisible" @click="toggleChat">
                <IconMessage aria-hidden="true" />{{ t('paperDetail.aiSidebarTitle') }}
              </button>
            </div>
            <PdfViewer :file-url="paperPreviewUrl" :file-id="paper.oss_file_id" />
          </div>

          <!-- 普通模式：论文详情 -->
          <div v-else class="paper-detail-content">
            <!-- 顶部操作栏 -->
            <div class="detail-topbar">
              <button class="back-btn" type="button" @click="$router.back()">
                <img src="@/assets/icons/back-left.svg?url" alt="" class="back-icon" />
                <span>{{ $t('common.back') }}</span>
              </button>
            </div>

            <!-- 论文标题区 -->
            <div class="detail-header">
              <h1 class="detail-title">{{ paper.title }}</h1>
              <div v-if="paper.authors?.length" class="detail-authors">
                <span v-for="(author, idx) in paper.authors" :key="author.id" class="detail-author">
                  {{ author.name }}<span v-if="idx < paper.authors.length - 1" class="detail-author-sep">,&nbsp;</span>
                </span>
              </div>
              <div v-if="paper.journal_name || hasPublishYear(paper.publish_year) || paper.paper_type != null" class="detail-meta">
                <span v-if="paper.journal_name">{{ paper.journal_name }}</span>
                <span v-if="hasPublishYear(paper.publish_year)">{{ paper.publish_year }}</span>
                <span v-if="paper.paper_type != null">{{ getPaperTypeLabel(paper.paper_type) }}</span>
              </div>
              <RecordStateFacts v-if="paper.recordState" :state="paper.recordState" />
              <div v-else class="detail-review-row">
                <span class="detail-review-badge" :class="`detail-review-badge--${paper.reviewStatus}`">
                  {{ getReviewStatusLabel(paper.reviewStatus) }}
                </span>
                <span v-if="paper.uploadUserName" class="detail-review-extra">
                  {{ $t('common.upload.uploadedBy', { name: paper.uploadUserName }) }}
                </span>
                <span v-if="paper.reviewedAt" class="detail-review-extra">
                  {{ $t('common.review.reviewedTime', { date: formatDate(paper.reviewedAt) }) }}
                </span>
              </div>
              <div v-if="paper.reviewNotes" class="detail-review-note">
                {{ $t('common.review.notes', { notes: paper.reviewNotes }) }}
              </div>
              <div class="paper-actions" :class="{ 'paper-actions--login': needsFileLogin }" role="group" :aria-label="t('paperDetail.actions')">
                <button
                  v-if="paperPreviewUrl || needsFileLogin"
                  ref="readButton"
                  class="read-fulltext-btn"
                  type="button"
                  @click="openFullText"
                >
                  <IconFile aria-hidden="true" />
                  {{ t(needsFileLogin && !paperPreviewUrl ? 'paperDetail.signInToRead' : 'common.readFullText') }}
                </button>
                <PaperBookmarkButton :paper-id="paper.id" :saved="bookmarked" @change="bookmarked = $event" />
                <button
                  v-if="features.aiChat"
                  class="chat-btn"
                  type="button"
                  aria-controls="paper-chat"
                  :aria-expanded="chatVisible"
                  @click="toggleChat"
                >
                  <IconMessage aria-hidden="true" />{{ t('paperDetail.aiSidebarTitle') }}
                </button>
                <a v-if="paperDownloadUrl" :href="paperDownloadUrl" target="_blank" rel="noopener" class="download-btn"
                  :aria-label="t('common.downloadPaper')">
                  <IconDownload aria-hidden="true" />{{ t('paperDetail.download') }}
                </a>
                <button v-else-if="needsFileLogin" class="download-btn" type="button" @click="requestLogin">
                  <IconDownload aria-hidden="true" />{{ t('paperDetail.signInToDownload') }}
                </button>
                <span v-else-if="!paperPreviewUrl" class="file-unavailable">{{ t('common.noFile') }}</span>
              </div>
            </div>

            <div class="detail-body">
              <section v-if="paper.abstract?.trim()" class="detail-section">
                <h2 class="section-heading">{{ t('paperDetail.abstractTitle') }}</h2>
                <p class="section-paragraph">{{ paper.abstract }}</p>
              </section>
              <p v-else class="detail-no-content">{{ t('common.noAbstract') }}</p>
              <ReviewChangeForm v-if="paper.claimId" subject-type="paper" :subject-id="paper.claimId" />
            </div>

            <PaperBibliography :paper-id="paper.id" :info="paperInfo" />
          </div>
        </div>
      </div>

      <template v-if="features.aiChat">
        <div v-if="docked" class="resize-handle" role="separator" aria-orientation="vertical"
          :aria-label="t('paperDetail.aiSidebarTitle')" tabindex="0"
          :aria-valuenow="sidebarWidth" :aria-valuemin="MIN_CHAT" :aria-valuemax="maxChat"
          @pointerdown="startResize" @pointermove="resize" @pointerup="endResize" @pointercancel="endResize"
          @keydown.left.prevent="setWidth(sidebarWidth + 20)" @keydown.right.prevent="setWidth(sidebarWidth - 20)"
        />
        <dialog
          id="paper-chat"
          ref="chatPanel"
          class="detail-sidebar"
          :class="{ 'detail-sidebar--docked': docked }"
          :style="docked ? { width: sidebarWidth + 'px' } : {}"
          :open="docked"
          :aria-label="t('paperDetail.aiSidebarTitle')"
          @cancel.prevent="closeChat"
          @click.self="closeChat"
        >
          <div class="sidebar-header">
            <IconMessage aria-hidden="true" />
            <span class="sidebar-header-title">{{ t('paperDetail.aiSidebarTitle') }}</span>
            <button class="chat-close" type="button" :aria-label="t('paperDetail.collapseAiSidebar')" @click="closeChat">
              <IconClose aria-hidden="true" />
            </button>
          </div>
          <div class="sidebar-ai">
            <AiChatPanel :compact="true" :paper-context="paperContext" />
          </div>
        </dialog>
      </template>
    </template>

    <div v-else class="detail-loading">{{ $t('paperDetail.notFound') }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import ReviewChangeForm from '@/components/ReviewChangeForm.vue'
import PaperBookmarkButton from '@/components/PaperBookmarkButton.vue'
import { useI18n } from 'vue-i18n'
import {
  IconClose,
  IconDownload,
  IconFile,
  IconLeft,
  IconMessage,
} from '@arco-design/web-vue/es/icon'
import { getPaper, type PaperResponse, type PaperReviewStatus } from '@/api/papers'
import { getBookmarkStatus } from '@/api/bookmarks'
import AiChatPanel from '@/components/AiChatPanel.vue'
import PdfViewer from '@/components/PdfViewer.vue'
import RecordStateFacts from '@/components/RecordStateFacts.vue'
import PaperBibliography from '@/components/PaperBibliography.vue'
import { usePublicConfig } from '@/composables/usePublicConfig'
import { LANGUAGE_LABEL_KEYS, PAPER_STATUS_LABEL_KEYS, PAPER_TYPE_LABEL_KEYS } from '@/i18n/helpers'
import { hasPublishYear } from '@/utils/papers'
import { resolveSafeHttpUrl } from '@/utils/url'
import { useAuth } from '@/composables/useAuth'

const route = useRoute()
const { t, locale } = useI18n()
const { features } = usePublicConfig()
const { isLoggedIn, token } = useAuth()

const isLoading = ref(true)
const paper = ref<PaperResponse | null>(null)

const bookmarked = ref(false)
const showPdfViewer = ref(false)

const paperPreviewUrl = computed(() => {
  const source = paper.value
  return resolveSafeHttpUrl(source?.preview_url === undefined ? source?.file_url : source.preview_url)
})

const paperDownloadUrl = computed(() => {
  const source = paper.value
  return resolveSafeHttpUrl(source?.download_url === undefined ? source?.file_url : source.download_url)
})
const needsFileLogin = computed(() => Boolean(paper.value?.oss_file_id) && !isLoggedIn.value &&
  (!paperPreviewUrl.value || !paperDownloadUrl.value))

const requestLogin = (): void => {
  window.dispatchEvent(new CustomEvent('auth:open-login', {
    detail: { returnTo: route.fullPath },
  }))
}

const openFullText = (): void => {
  if (paperPreviewUrl.value) {
    showPdfViewer.value = true
    return
  }

  if (needsFileLogin.value) {
    requestLogin()
  }
}

const paperContext = computed(() => {
  if (!paper.value) return undefined
  const p = paper.value
  const parts: string[] = [`你是一个论文阅读助手，以下是用户正在阅读的论文信息，请基于此内容回答用户的问题。`]
  parts.push(`论文ID：${p.id}`)
  parts.push(`标题：${p.title}`)
  if (p.authors?.length) parts.push(`作者：${p.authors.map(a => a.name).join('、')}`)
  if (p.journal_name) parts.push(`期刊/来源：${p.journal_name}`)
  if (hasPublishYear(p.publish_year)) parts.push(`发表年份：${p.publish_year}`)
  if (p.keywords?.length) parts.push(`关键词：${p.keywords.join('、')}`)
  if (p.abstract) parts.push(`摘要：${p.abstract}`)
  return parts.join('\n')
})

const formatDate = (value: string): string => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value.slice(0, 10)
  }

  return new Intl.DateTimeFormat(locale.value, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

const getReviewStatusLabel = (status: PaperReviewStatus): string => {
  return t(PAPER_STATUS_LABEL_KEYS[status])
}

const getPaperTypeLabel = (value: number): string => {
  const key = PAPER_TYPE_LABEL_KEYS[value as keyof typeof PAPER_TYPE_LABEL_KEYS] ?? 'common.paperTypes.other'
  return t(key)
}

const getLanguageLabel = (value: number): string => {
  const key = LANGUAGE_LABEL_KEYS[value as keyof typeof LANGUAGE_LABEL_KEYS] ?? 'common.languages.other'
  return t(key)
}

const paperInfo = computed(() => {
  const record = paper.value
  if (!record) return undefined
  return {
    doi: record.doi,
    keywords: record.keywords,
    language: record.language != null ? getLanguageLabel(record.language) : undefined,
    type: record.paper_type != null ? getPaperTypeLabel(record.paper_type) : undefined,
    pages: record.pages,
    citations: record.citation_count,
    published: record.publish_date ? formatDate(record.publish_date) : undefined,
  }
})

let paperController: AbortController | undefined
const loadPaper = async (): Promise<void> => {
  paperController?.abort()
  const current = new AbortController()
  paperController = current
  paper.value = null
  showPdfViewer.value = false
  bookmarked.value = false
  isLoading.value = true
  try {
    const id = route.params.id as string
    const [p, status] = await Promise.all([
      getPaper(id, current.signal),
      isLoggedIn.value
        ? getBookmarkStatus(id, false).catch(() => ({ bookmarked: false }))
        : Promise.resolve({ bookmarked: false }),
    ])
    if (!current.signal.aborted) {
      paper.value = p
      bookmarked.value = status.bookmarked
    }
  } catch {
    if (!current.signal.aborted) paper.value = null
  } finally {
    if (!current.signal.aborted) isLoading.value = false
  }
}

watch([() => route.params.id, token], loadPaper, { immediate: true, flush: 'sync' })

// Size the split against the space left by site navigation, not the viewport.
const MIN_CHAT = 300
const MIN_READER = 650
const page = ref<HTMLElement>()
const chatPanel = ref<HTMLDialogElement>()
const readButton = ref<HTMLButtonElement>()
const closeReader = ref<HTMLButtonElement>()
const available = ref(0)
const preferredWidth = ref(390)
const maxChat = computed(() => Math.min(600, available.value - MIN_READER))
const wide = computed(() => maxChat.value >= MIN_CHAT)
const sidebarWidth = computed(() => Math.min(preferredWidth.value, maxChat.value))
const wideOpen = ref(true)
const drawerOpen = ref(false)
const docked = computed(() => features.value.aiChat && wide.value && wideOpen.value)
const chatVisible = computed(() => docked.value || drawerOpen.value)
let observer: ResizeObserver | undefined

onMounted(() => {
  if (!page.value) return
  available.value = page.value.clientWidth
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(([entry]) => {
    if (entry) available.value = Math.floor(entry.contentRect.width)
  })
  observer.observe(page.value)
})

const closeDrawer = (): void => {
  if (drawerOpen.value) chatPanel.value?.close()
  drawerOpen.value = false
}
watch(wide, closeDrawer, { flush: 'sync' })
watch([isLoading, () => features.value.aiChat], closeDrawer)
const closeChat = (): void => {
  if (docked.value) wideOpen.value = false
  else closeDrawer()
}
const toggleChat = (): void => {
  if (chatVisible.value) return closeChat()
  if (wide.value) wideOpen.value = true
  else if (chatPanel.value) {
    chatPanel.value.showModal()
    drawerOpen.value = true
  }
}

const setWidth = (width: number): void => {
  preferredWidth.value = Math.max(MIN_CHAT, Math.min(maxChat.value, Math.round(width)))
}
const startResize = (event: PointerEvent): void => {
  if (event.button !== 0) return
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
}
const resize = (event: PointerEvent): void => {
  if (page.value && (event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) {
    setWidth(page.value.getBoundingClientRect().right - event.clientX)
  }
}
const endResize = (event: PointerEvent): void => {
  const handle = event.currentTarget as HTMLElement
  if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
}

watch(showPdfViewer, (reading) => {
  if (reading) closeReader.value?.focus()
  else readButton.value?.focus({ preventScroll: true })
}, { flush: 'post' })

onBeforeUnmount(() => {
  paperController?.abort()
  observer?.disconnect()
})
</script>

<style lang="sass" scoped>
.paper-detail-page
  display: flex
  height: calc(100vh - var(--scholar-navbar-height))
  height: calc(100dvh - var(--scholar-navbar-height))
  color: var(--scholar-text-1)
  background: var(--scholar-bg-white)

.detail-loading
  flex: 1
  display: grid
  place-items: center
  padding: 24px
  color: var(--scholar-text-desc)

.paper-detail-main
  flex: 1
  min-width: 0
  container: paper-reader / inline-size

.paper-detail-main-scroll
  box-sizing: border-box
  height: 100%
  overflow-y: auto
  padding: 24px clamp(20px, 4.5cqi, 48px) 60px

  &--reading
    padding: 0
    overflow: hidden

.paper-detail-content
  max-width: 790px
  margin: 0 auto
  overflow-wrap: anywhere

.detail-topbar
  margin-bottom: 18px

.paper-detail-page :is(a, button, .resize-handle):focus-visible
  outline: 2px solid var(--scholar-primary)
  outline-offset: 2px

.back-btn
  display: inline-flex
  align-items: center
  gap: 6px
  height: 38px
  padding: 0 17px
  border: 1px solid rgba(0, 73, 143, 0.3)
  border-radius: 999px
  background: transparent
  color: #00498f
  font-family: 'PingFang SC', sans-serif
  font-size: 14px
  font-weight: 500
  cursor: pointer
  letter-spacing: -0.1504px
  line-height: 20px
  transition: background 0.2s ease

.back-btn:hover
  background: rgba(0, 73, 143, 0.04)

.back-icon
  width: 16px
  height: 16px

// 论文标题区
.detail-header
  padding-bottom: 20px
  border-bottom: 1px solid var(--scholar-divider)

.detail-title
  font-family: 'Inter', sans-serif
  font-size: clamp(22px, 3.5cqi, 30px)
  font-weight: 700
  line-height: 1.32
  color: #10233e
  letter-spacing: -0.015em
  text-wrap: balance
  margin: 0 0 12px

.detail-authors
  display: flex
  flex-wrap: wrap
  gap: 0
  margin-bottom: 10px
  font-family: 'Inter', sans-serif
  font-size: 15px
  font-weight: 400
  color: #45556c
  line-height: 22px

.detail-author-sep
  color: #45556c

.detail-meta
  display: flex
  align-items: center
  gap: 8px
  flex-wrap: wrap
  line-height: 24px
  color: var(--scholar-text-2)
  font-size: 14px
  span + span::before
    content: '·'
    margin-right: 8px
    color: var(--scholar-text-desc)

.detail-review-row
  display: flex
  align-items: center
  gap: 10px
  flex-wrap: wrap
  margin-top: 16px

.detail-review-badge
  display: inline-flex
  align-items: center
  height: 28px
  padding: 0 12px
  border-radius: 999px
  font-size: 12px
  font-weight: 600

.detail-review-badge--pending_review
  background: #fff7e8
  color: #d48806

.detail-review-badge--changes_requested
  background: #e8f4ff
  color: #0050b3

.detail-review-badge--approved
  background: #f0f9eb
  color: #389e0d

.detail-review-badge--draft, .detail-review-badge--archived
  background: #fff1f0
  color: #cf1322

.detail-review-extra
  font-size: 13px
  color: var(--scholar-text-3)

.detail-review-note
  margin-top: 12px
  font-size: 13px
  line-height: 1.7
  color: #8a2d1d
  background: #fff7f5
  border-radius: 12px
  padding: 12px 14px

// 论文正文
.detail-body
  margin-top: 22px

.detail-no-content
  font-size: 14px
  margin: 0
  color: var(--scholar-text-desc)

.detail-section
  margin-bottom: 24px

.section-heading
  font-family: 'Inter', sans-serif
  font-size: 18px
  font-weight: 700
  line-height: 28px
  color: #0f172b
  letter-spacing: -0.4492px
  margin: 0 0 12px

.section-paragraph
  font-family: 'Inter', sans-serif
  font-size: 16px
  font-weight: 400
  line-height: 1.75
  color: #1d293d
  white-space: pre-line
  margin: 0 0 12px

.paper-actions, .reader-tools
  display: flex
  flex-wrap: wrap
  align-items: center
  gap: 10px
  margin-top: 22px

.read-fulltext-btn, .chat-btn, .download-btn, .reading-mode-close, .chat-close
  min-height: 44px
  padding: 0 14px
  border: 1px solid transparent
  border-radius: 8px
  background: transparent
  color: var(--scholar-primary)
  font: inherit
  font-size: 14px
  font-weight: 550
  cursor: pointer
  display: inline-flex
  align-items: center
  justify-content: center
  gap: 6px
  text-decoration: none

  :deep(.arco-icon)
    flex: none
    font-size: 17px

.read-fulltext-btn
  background: var(--scholar-primary)
  color: #fff
  font-size: 15px
  font-weight: 600
  padding: 0 20px

  &:hover
    background: var(--scholar-primary-hover)

.chat-btn
  border-color: #bdcfe6

.chat-btn:hover, .chat-btn[aria-expanded=true], .reading-mode-close:hover, .chat-close:hover
  background: var(--scholar-primary-light)

.download-btn
  padding: 0 6px
  color: var(--scholar-text-2)
  font-weight: 400

  &:hover, &:focus-visible
    color: var(--scholar-primary)
    text-decoration: underline
    text-underline-offset: 4px

.file-unavailable
  font-size: 14px
  color: var(--scholar-text-desc)

.reading-mode
  height: 100%
  display: flex
  flex-direction: column

  :deep(.pdf-viewer)
    flex: 1
    min-height: 0
    border: none
    border-radius: 0
    display: flex
    flex-direction: column
    overflow: hidden

  :deep(.pdf-pages)
    max-height: none
    flex: 1

.reader-tools
  margin: 0
  justify-content: space-between
  padding: 6px 14px
  border-bottom: 1px solid var(--scholar-divider)

.resize-handle
  position: relative
  width: 0
  flex: none
  cursor: col-resize
  touch-action: none
  z-index: 12

  &::before
    position: absolute
    content: ''
    inset: 0 -6px

  &::after
    position: absolute
    content: ''
    width: 4px
    border-radius: 4px
    height: 42px
    top: calc(50% - 21px)
    left: -2px
    background: var(--scholar-border-input)

  &:hover::after, &:focus-visible::after
    background: var(--scholar-primary)

.detail-sidebar
  box-sizing: border-box
  border: 0
  background: #fcfdfd
  color: var(--scholar-text-1)
  margin: 0
  padding: 0
  max-width: none
  max-height: none
  overflow: hidden

  &[open]
    display: flex
    flex-direction: column

  &--docked
    position: static
    height: 100%
    flex: none
    border-left: 1px solid var(--scholar-divider)

  &:modal
    position: fixed
    inset: 0 0 0 auto
    width: min(440px, 100vw)
    height: 100dvh
    padding-bottom: env(safe-area-inset-bottom)

  &::backdrop
    background: rgba(15, 23, 42, .32)

.sidebar-header
  display: flex
  align-items: center
  gap: 8px
  padding: 6px 10px 6px 20px
  border-bottom: 1px solid var(--scholar-divider)
  background: #fff
  color: var(--scholar-primary)

.sidebar-header-title
  font-size: 15px
  font-weight: 600
  color: #0f172b
  flex: 1

.sidebar-ai
  flex: 1
  display: flex
  flex-direction: column
  overflow: hidden

@container paper-reader (max-width: 540px)
  .paper-detail-main-scroll:not(.paper-detail-main-scroll--reading)
    padding: 16px 16px 48px
  .paper-actions, .reader-tools
    gap: 5px
  .paper-actions:lang(en), .paper-actions--login
    display: grid
    grid-template-columns: repeat(2, minmax(0, 1fr))
  .paper-actions :is(.read-fulltext-btn, .chat-btn, .paper-bookmark), .reader-tools button
    padding: 0 7px
    font-size: 14px
    gap: 4px
  .download-btn
    padding: 0 2px
    gap: 4px
  .detail-review-row
    gap: 6px 10px
  .detail-topbar
    margin-bottom: 14px

@container paper-reader (max-width: 350px)
  .paper-actions
    display: grid
    grid-template-columns: repeat(2, minmax(0, 1fr))
</style>
