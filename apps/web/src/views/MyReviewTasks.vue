<template>
  <div class="scholar-workspace review-workspace">
    <div class="ws-container">
      <div class="ws-crumbs">
        <icon-book aria-hidden="true" />{{ t('workspace.reviewLibrary') }}
      </div>
      <header class="ws-header">
        <div>
          <h1>{{ t('governance.myReviews') }}</h1>
          <p>{{ t('workspace.myHint') }}</p>
        </div>
        <MyClaimInboxLink />
      </header>
      <nav class="ws-tabs inbox-tabs" :aria-label="t('governance.myReviews')">
        <button
          type="button"
          :disabled="sending"
          :aria-pressed="tab === 'tasks'"
          @click="changeTab('tasks')"
        >
          <icon-check-circle aria-hidden="true" />{{ t('governance.tasks') }}
        </button>
        <button
          type="button"
          :disabled="sending"
          :aria-pressed="tab === 'applications'"
          @click="changeTab('applications')"
        >
          <icon-file aria-hidden="true" />{{ t('governance.applications') }}
        </button>
        <button type="button" :disabled="sending" :aria-pressed="tab === 'cc'" @click="changeTab('cc')">
          <icon-copy aria-hidden="true" />{{ t('reviewCc.inbox') }}
        </button>
      </nav>
      <section class="ws-card review-inbox" :aria-busy="loading">
        <header class="ws-row">
          <h2>{{ t(tab === 'cc' ? 'reviewCc.inbox' : tab === 'tasks' ? 'workspace.queue' : 'workspace.requests') }}</h2>
        </header>
        <div v-if="error" class="ws-message" role="alert">
          {{ error }}
          <button v-if="!withdrawing" type="button" @click="load(retryOffset)">
            {{ t('adminHome.retry') }}
          </button>
        </div>
        <p v-if="loading" class="ws-message" role="status">{{ t('common.loading') }}</p>
        <template v-if="tab !== 'applications'">
          <WorkspaceState
            v-if="!loading && !error && !tasks.length"
            :title="t(tab === 'cc' ? 'reviewCc.empty' : 'workspace.tasksClear')"
            :description="t(tab === 'cc' ? 'reviewCc.emptyHint' : 'governance.noTasks')"
            ><template #icon><icon-copy v-if="tab === 'cc'" /><icon-check-circle v-else /></template
          ></WorkspaceState>
          <article v-for="task in tasks" :key="task.id" class="record review-record">
            <div class="ws-row">
              <h3>
                <router-link :to="'/reviews/tasks/' + task.id">{{
                  task.material.title || t('governance.reviewMaterial')
                }}</router-link>
              </h3>
              <span class="ws-badge" :data-review-state="task.status">{{ statusLabel(task.status) }}</span>
            </div>
            <p class="review-meta"><strong>{{ task.stage }}</strong><span>{{ t('governance.round', { number: task.round }) }}</span></p>
            <p v-if="task.kind === 'cc'" class="ws-note">{{ t('reviewCc.readOnly') }}</p>
            <p v-else-if="task.dueAt">
              {{ t('governance.due') }}
              <time :datetime="task.dueAt">{{ new Date(task.dueAt).toLocaleString(locale) }}</time>
            </p>
          </article>
        </template>
        <template v-else>
          <WorkspaceState
            v-if="!loading && !error && !applications.length"
            :title="t('workspace.requestsClear')"
            :description="t('governance.noApplications')"
            ><template #icon><icon-file /></template
          ></WorkspaceState>
          <article v-for="item in applications" :key="item.id" class="record review-record">
            <div class="ws-row">
              <h3>{{ item.rounds[0]?.material.title || t('governance.reviewMaterial') }}</h3>
              <span class="ws-badge" :data-review-state="item.status">{{ statusLabel(item.status) }}</span>
            </div>
            <details v-for="round in item.rounds" :key="round.id">
              <summary>
                {{ t('governance.round', { number: round.number }) }} ·
                {{ statusLabel(round.status) }} · {{ statusLabel(round.executionStatus) }}
              </summary>
              <ul>
                <li v-for="(stage, index) in round.stages" :key="index">
                  {{ stage.name }} — {{ statusLabel(stage.status) }} ({{ completion(stage.tasks) }})
                </li>
              </ul>
            </details>
            <div class="ws-actions">
              <router-link class="ws-tool" :to="'/reviews/cases/' + item.id"
                >{{ t('reviewProgress.open') }}<icon-right aria-hidden="true"
              /></router-link>
              <button
                v-if="canWithdraw(item)"
                type="button"
                :disabled="sending"
                @click="startWithdrawal(item)"
              >
                {{ t('governance.withdrawApplication') }}
              </button>
            </div>
            <form v-if="withdrawing?.id === item.id" class="ws-section" @submit.prevent="withdraw">
              <p>{{ t('governance.closeNotice') }}</p>
              <label
                >{{ t('governance.reason')
                }}<textarea v-model="withdrawNotes" required maxlength="2000" />
              </label>
              <div class="ws-actions">
                <button :disabled="sending || !withdrawNotes.trim()">
                  {{ t('governance.withdrawApplication') }}
                </button>
                <button type="button" :disabled="sending" @click="withdrawing = null">
                  {{ t('governance.cancel') }}
                </button>
              </div>
            </form>
          </article>
        </template>
        <button
          v-if="nextOffset !== null && !error"
          :disabled="loading || sending"
          @click="load(nextOffset)"
        >
          {{ t('governance.more') }}
        </button>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import MyClaimInboxLink from '@/components/MyClaimInboxLink.vue'
import { IconBook, IconCheckCircle, IconCopy, IconFile, IconRight } from '@arco-design/web-vue/es/icon'
import WorkspaceState from '@/components/WorkspaceState.vue'
import '@/theme/workspace.css'
import '@/theme/review-workspace.css'
import { onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  loadReviewTasks,
  loadReviewApplications,
  governancePost,
  type ReviewTask,
  type ReviewApplication,
} from '@/api/governance'
const { t, te, locale } = useI18n()
const route = useRoute()
const router = useRouter()
type InboxTab = 'tasks' | 'applications' | 'cc'
const tab = ref<InboxTab>('tasks')
const tasks = ref<ReviewTask[]>([])
const applications = ref<ReviewApplication[]>([])
const loading = ref(false)
const error = ref('')
const sending = ref(false)
const retryOffset = ref(0)
const nextOffset = ref<number | null>(null)
const withdrawing = ref<ReviewApplication | null>(null)
const withdrawNotes = ref('')
const completion = (items: Array<{ status: string }>): string =>
  `${items.filter((item) => item.status === 'approved').length}/${items.length}`
const canWithdraw = (application: ReviewApplication): boolean =>
  ['pending_review', 'changes_requested'].includes(application.status) &&
  Boolean(application.rounds[0]?.versionId)
let controller: AbortController | null = null
const statusLabel = (status: string): string =>
  te(`governance.status.${status}`) ? t(`governance.status.${status}`) : status
const load = async (offset = 0): Promise<void> => {
  retryOffset.value = offset
  controller?.abort()
  const current = new AbortController()
  controller = current
  loading.value = true
  error.value = ''
  try {
    if (tab.value !== 'applications') {
      const data = await loadReviewTasks(offset, current.signal, tab.value)
      if (current.signal.aborted) return
      tasks.value = offset ? [...tasks.value, ...data.items] : data.items
      nextOffset.value = data.nextOffset
    } else {
      const data = await loadReviewApplications(offset, current.signal)
      if (current.signal.aborted) return
      applications.value = offset ? [...applications.value, ...data.items] : data.items
      nextOffset.value = data.nextOffset
    }
  } catch (cause) {
    if (!current.signal.aborted)
      error.value = cause instanceof Error ? cause.message : t('governance.failed')
  } finally {
    if (controller === current) loading.value = false
  }
}
const changeTab = (value: InboxTab): void => {
  if (tab.value === value || sending.value) return
  void router.push({ path: route.path, query: { ...route.query, tab: value } })
}
watch(
  () => route.query.tab,
  (value) => {
    tab.value = value === 'applications' || value === 'cc' ? value : 'tasks'
    withdrawing.value = null
    withdrawNotes.value = ''
    tasks.value = []
    applications.value = []
    nextOffset.value = null
    void load()
  },
  { immediate: true },
)
const startWithdrawal = (item: ReviewApplication): void => {
  withdrawing.value = item
  withdrawNotes.value = ''
}
const withdraw = async (): Promise<void> => {
  if (!withdrawing.value || sending.value || !withdrawNotes.value.trim()) return
  sending.value = true
  error.value = ''
  try {
    await governancePost(
      '/v1/reviews/cases/' + withdrawing.value.id + '/close',
      {
        versionId: withdrawing.value.rounds[0]!.versionId,
        outcome: 'withdrawn',
        notes: withdrawNotes.value,
      },
      controller?.signal,
    )
    withdrawing.value = null
    withdrawNotes.value = ''
    await load()
  } catch (cause) {
    if (!controller?.signal.aborted)
      error.value = cause instanceof Error ? cause.message : t('governance.failed')
  } finally {
    sending.value = false
  }
}
onUnmounted(() => controller?.abort())
</script>
<style scoped>
.record > * + * {
  margin-top: 8px;
}
.record p {
  color: var(--ws-muted);
}
h2 {
  font-size: 18px;
}
</style>
