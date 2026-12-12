<template>
  <section class="ws-panel">
    <header class="ws-intro">
      <h2>{{ $t('governance.reviewSettings') }}</h2>
      <p>{{ $t('governance.grantNotice') }}</p>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="feedback" role="status" class="ws-note">{{ feedback }}</p>
    <p v-if="busy" role="status">{{ $t('common.loading') }}</p>
    <template v-if="state">
      <section v-if="state.modes?.length" class="ws-card active-review-modes">
        <h3>{{ t('delegate.activeMode') }}</h3>
        <p class="ws-note">{{ t('delegate.modeHint') }}</p>
        <div class="mode-grid">
          <div v-for="item in state.modes" :key="item.contentType" class="ws-row mode-row">
          <div><strong>{{ t(item.contentType === 'paper' ? 'governance.paper' : 'governance.thesis') }}</strong>
            <p>{{ t('delegate.' + item.mode) }} · {{ t('delegate.pending', { count: item.pending }) }}</p>
          </div>
          <router-link class="ws-tool" :to="item.mode === 'governed' ? '/reviews' : item.contentType === 'paper' ? '/admin/papers?status=pending_review' : '/admin/theses'">
            {{ t(item.mode === 'governed' ? 'governance.tasks' : item.contentType === 'paper' ? 'delegate.queue' : 'governance.thesis') }}
          </router-link>
          </div>
        </div>
      </section>
      <details class="ws-card mode-settings">
        <summary>{{ t('delegate.configure') }}</summary>
        <section class="ws-section">
        <h3>{{ $t('workspace.grants') }}</h3>
        <div class="ws-row"><p class="ws-note">{{ t('reviewPlanning.hint') }}</p><button type="button" :disabled="busy" @click="perform(refresh, false)">{{ t('reviewPlanning.refresh') }}</button></div>
        <div v-for="plan in state.plans" :key="plan.id" class="plan-row">
          <strong>{{ plan.internalId }} · {{ t('governance.roles.' + plan.role) }}</strong>
          <span>{{ plan.candidate ? t('reviewPlanning.matched', { name: plan.candidate.name }) : t('reviewPlanning.waiting') }}</span>
          <details><summary>{{ t('reviewPlanning.inspect') }}</summary>
            <p>{{ t('governance.reason') }}：{{ plan.notes }}</p>
            <p v-if="plan.endsAt">{{ t('governance.expires') }}：{{ new Date(plan.endsAt).toLocaleString() }}</p>
            <p v-if="plan.nodeId">{{ t('governance.unit') }}：{{ state.nodes.find(n => n.id === plan.nodeId)?.name || plan.nodeId }}</p>
            <label v-else-if="requiresUnit(plan.role)">{{ t('governance.unit') }}
              <select v-model="planUnits[plan.id]"><option value="">{{ t('delegate.chooseUnit') }}</option><option v-for="node in state.nodes" :key="node.id" :value="node.id">{{ node.name }}</option></select>
            </label>
            <div class="ws-actions">
              <button v-if="plan.candidate" :disabled="busy || (!!plan.endsAt && Date.parse(plan.endsAt) <= Date.now()) || (requiresUnit(plan.role) && !plan.nodeId && !planUnits[plan.id])" @click="confirmPlan(plan)">{{ t('reviewPlanning.confirm') }}</button>
              <button :disabled="busy" @click="cancelPlan(plan.id)">{{ t('reviewPlanning.cancel') }}</button>
            </div>
          </details>
        </div>
        <p v-if="!state.grants.length && !state.plans?.length" class="ws-note">{{ $t('personnel.empty') }}</p>
        <ul v-if="state.grants.length" class="grant-list">
          <li v-for="item in state.grants" :key="item.id">
            {{ personLabel(item.person) }} — {{ $t(`governance.roles.${item.role}`) }} ·
            {{
              item.revokedAt
                ? $t('governance.revoked')
                : item.endsAt && Date.parse(item.endsAt) <= Date.now() ? t('reviewPlanning.expired')
                : item.startsAt && Date.parse(item.startsAt) > Date.now() ? t('reviewPlanning.scheduled')
                : !item.person.is_active ? t('reviewPlanning.inactive')
                : item.person.userId
                  ? $t('governance.activated')
                  : $t('governance.notActivated')
            }}
            <button v-if="!item.revokedAt" :disabled="busy" @click="revoking = item.id">
              {{ $t('governance.revoke') }}
            </button>
          </li>
        </ul>
        <form v-if="revoking" class="settings-form" @submit.prevent="revoke">
          <label
            >{{ $t('governance.reason')
            }}<input v-model="revokeNotes" required maxlength="2000" /></label
          ><button :disabled="busy">{{ $t('governance.confirmRevoke') }}</button
          ><button type="button" @click="revoking = ''">{{ $t('governance.cancel') }}</button>
        </form>
        <details class="ws-disclosure">
          <summary>{{ $t('governance.grant') }}</summary>
          <label>{{ t('reviewPlanning.method') }}
            <select v-model="grantMode"><option value="person">{{ t('reviewPlanning.known') }}</option><option value="plan">{{ t('reviewPlanning.byId') }}</option></select>
          </label>
          <form class="settings-form" @submit.prevent="perform(refresh)">
            <label
              >{{ $t('governance.searchUnit')
              }}<input v-model="nodeSearch" maxlength="200" /></label
            ><button :disabled="busy">{{ $t('governance.search') }}</button>
          </form>
          <form v-if="grantMode === 'person'" class="settings-form" @submit.prevent="searchPeople">
            <label
              >{{ $t('governance.findPerson') }}<input v-model="search" maxlength="100" /></label
            ><button :disabled="busy">{{ $t('governance.search') }}</button>
          </form>
          <form class="settings-form" @submit.prevent="grant">
            <label v-if="grantMode === 'plan'">{{ t('reviewPlanning.identifier') }}<input v-model.trim="planNumber" maxlength="100" required autocapitalize="off" /></label>
            <label v-else
              >{{ $t('governance.person')
              }}<select v-model="grantForm.personId" required>
                <option v-for="person in people" :key="person.id" :value="person.id" :disabled="!person.is_active">
                  {{ personLabel(person) }} · {{ person.internalId }}
                </option>
              </select></label
            >
            <label
              >{{ $t('governance.role')
              }}<select v-model="grantForm.role" @change="grantForm.nodeId = ''">
                <option v-for="role in roles" :key="role" :value="role">
                  {{ $t(`governance.roles.${role}`) }}
                </option>
              </select></label
            >
            <p v-if="institutionOnly" class="ws-note">
              {{ t('governance.unit') }} · {{ t('governance.institutionScope') }}
            </p>
            <label v-else
              >{{ $t('governance.unit')
              }}<select v-model="grantForm.nodeId" :required="unitRequired && grantMode === 'person'">
                <option value="" :disabled="unitRequired && grantMode === 'person'">{{ $t(unitRequired ? 'delegate.chooseUnit' : 'governance.institutionScope') }}</option>
                <option v-for="node in state.nodes" :key="node.id" :value="node.id">
                  {{ node.name }}
                </option>
              </select></label
            >
            <label
              >{{ $t('governance.expires')
              }}<input v-model="grantForm.endsAt" type="datetime-local"
            /></label>
            <label
              >{{ $t('governance.reason')
              }}<input v-model="grantForm.notes" required maxlength="2000"
            /></label>
            <p v-if="grantForm.role === 'unit_submitter'" class="ws-note">{{ t('delegate.grantHint') }}</p>
            <button :disabled="busy || !grantForm.notes.trim() || (grantMode === 'plan' ? !planNumber : !grantForm.personId || (unitRequired && !grantForm.nodeId))">{{ t(grantMode === 'plan' ? 'reviewPlanning.savePlan' : 'governance.grant') }}</button>
          </form>
        </details>
      </section>
      <section class="ws-section">
        <h3>{{ $t('governance.workflow') }}</h3>
        <p>{{ $t('governance.workflowNotice') }}</p>
        <details class="ws-disclosure">
          <summary>{{ $t('workspace.workflowEdit') }}</summary>
          <label
            >{{ $t('governance.contentType')
            }}<select v-model="contentType" @change="selectWorkflow">
              <option value="paper">{{ $t('governance.paper') }}</option>
              <option value="degree_thesis">{{ $t('governance.thesis') }}</option>
            </select></label
          >
          <p v-if="editingRevision" class="ws-note">{{ t('reviewPlanning.draftActive') }}</p>
          <form class="settings-form" @submit.prevent="saveWorkflow(false)">
            <label
              >{{ $t('governance.workflowName')
              }}<input v-model="workflowName" required maxlength="100"
            /></label>
            <fieldset v-for="(step, index) in stages" :key="index">
              <legend>{{ $t('governance.stage', { number: index + 1 }) }}</legend>
              <label
                >{{ $t('governance.stageName')
                }}<input v-model="step.name" required maxlength="100"
              /></label>
              <label
                >{{ $t('governance.deadline')
                }}<input
                  v-model.number="step.deadlineHours"
                  required
                  type="number"
                  min="1"
                  max="8760"
              /></label>
              <label v-for="choice in choices" :key="choice"
                ><input
                  type="checkbox"
                  :checked="hasGroup(step, choice)"
                  @change="toggleGroup(step, choice)"
                />{{ $t(`governance.groups.${choice}`) }}</label
              >
              <label
                >{{ t('reviewPlanning.fixedUnit') }}
                <select :value="fixedUnit(step)" @change="setFixedUnit(step, ($event.target as HTMLSelectElement).value)">
                  <option value="">{{ t('reviewPlanning.noFixedUnit') }}</option><option value="pending">{{ t('reviewPlanning.unitLater') }}</option><option v-for="node in state.nodes" :key="node.id" :value="node.id">{{ node.name }}</option>
                </select></label>
              <label
                >{{ $t('governance.ccRecipients')
                }}<select v-model="step.ccPersonIds" multiple>
                  <option v-for="person in people" :key="person.id" :value="person.id">
                    {{ person.name }} · {{ person.internalId }}
                  </option>
                </select></label
              >
              <button v-if="stages.length > 1" type="button" @click="stages.splice(index, 1)">
                {{ $t('governance.removeStage') }}
              </button>
            </fieldset>
            <button v-if="stages.length < 10" type="button" @click="addStage">
              {{ $t('governance.addStage') }}
            </button>
            <p class="ws-note">{{ t('reviewPlanning.draftHint') }}</p>
            <div class="ws-actions"><button type="button" :disabled="busy" @click="saveWorkflow(true)">{{ t('reviewPlanning.saveDraft') }}</button>
              <button class="ws-primary" :disabled="busy">{{ $t('governance.saveWorkflow') }}</button></div>
          </form>
        </details>
      </section>
      </details>
      <section class="ws-card">
        <h3>{{ $t('governance.pendingTasks') }}</h3>
        <p v-if="!state.tasks.length" class="ws-note">{{ $t('workspace.noTasksAdmin') }}</p>
        <article v-for="task in state.tasks" :key="task.id" class="task-card">
          <h4>{{ task.material.title }}</h4>
          <p>{{ task.stage }} · {{ task.exception || $t('governance.awaitingReviewer') }}</p>
          <router-link :to="`/reviews/cases/${task.caseId}`">{{
            $t('reviewProgress.open')
          }}</router-link>
          <button
            v-if="task.kind !== 'routing' && task.kind !== 'relationship'"
            :disabled="busy"
            @click="selectTask(task)"
          >
            {{ $t('governance.reassign') }}
          </button>
          <button
            :disabled="busy"
            @click="prepareRestart(task)"
          >
            {{ $t('routing.restart') }}
          </button>
          <button :disabled="busy" @click="selectParticipants(task)">
            {{ $t('governance.verifyParticipants') }}
          </button>
        </article>
        <form v-if="restartTask" class="settings-form" @submit.prevent="restartRound">
          <p>{{ $t('routing.restartNotice') }}</p>
          <label
            >{{ $t('governance.reason')
            }}<input v-model="restartNotes" required maxlength="2000" /></label
          ><button :disabled="busy || !restartNotes.trim()">{{ $t('routing.restart') }}</button
          ><button type="button" @click="restartTask = null">{{ $t('governance.cancel') }}</button>
        </form>
        <form v-if="participantTask" class="settings-form" @submit.prevent="saveParticipants">
          <p>{{ $t('governance.participantNotice') }}</p>
          <ul>
            <li v-for="person in participantPeople" :key="person.id">{{ person.name }}</li>
          </ul>
          <label
            >{{ $t('governance.publicationUnits')
            }}<select v-model="participantNodes" multiple>
              <option v-for="node in state.nodes" :key="node.id" :value="node.id">
                {{ node.name }}
              </option>
            </select></label
          >
          <label
            >{{ $t('governance.reason')
            }}<input v-model="participantNotes" required maxlength="2000"
          /></label>
          <button :disabled="busy || !participantPeople.length">
            {{ $t('governance.confirmParticipants') }}</button
          ><button type="button" @click="participantTask = null">
            {{ $t('governance.cancel') }}
          </button>
        </form>
        <form v-if="selectedTask" class="settings-form" @submit.prevent="reassign">
          <p>{{ $t('governance.reassignNotice') }}</p>
          <label
            >{{ $t('governance.person')
            }}<select v-model="assignment.personId" required>
              <option v-for="person in people" :key="person.id" :value="person.id">
                {{ person.name }} · {{ person.internalId }}
              </option>
            </select></label
          >
          <label
            >{{ $t('governance.unit')
            }}<select v-model="assignment.nodeId">
              <option value="">{{ $t('governance.institutionScope') }}</option>
              <option v-for="node in state.nodes" :key="node.id" :value="node.id">
                {{ node.name }}
              </option>
            </select></label
          >
          <label
            >{{ $t('governance.reason')
            }}<input v-model="assignment.notes" required maxlength="2000" /></label
          ><button :disabled="busy">{{ $t('governance.confirmReassign') }}</button
          ><button type="button" @click="selectedTask = null">{{ $t('governance.cancel') }}</button>
        </form>
      </section>
      <section class="ws-card">
        <h3>{{ $t('governance.notifications') }}</h3>
        <p v-for="item in state.notifications" :key="item.status">
          {{ item.status }}: {{ item._count }}
        </p>
        <form class="settings-form" @submit.prevent="retryNotifications">
          <label
            >{{ $t('governance.reason')
            }}<input v-model="retryNotes" required maxlength="2000" /></label
          ><button :disabled="busy">{{ $t('governance.retryNotifications') }}</button>
        </form>
        <button :disabled="busy || !retryNotes.trim()" @click="reconcileNotifications">
          {{ $t('governance.reconcileNotifications') }}
        </button>
        <div class="ws-section">
          <h3>{{ $t('governance.executionFailures') }}</h3>
          <p v-if="!state.executionFailures.length" class="ws-note">
            {{ $t('workspace.noFailures') }}
          </p>
          <article v-for="failure in state.executionFailures" :key="failure.id">
            <p>{{ $t(`governance.changeKinds.${failure.kind}`) }} · {{ failure.error }}</p>
            <router-link :to="`/reviews/cases/${failure.caseId}`">{{
              $t('reviewProgress.open')
            }}</router-link
            ><button :disabled="busy || !retryNotes.trim()" @click="retryExecution(failure.id)">
              {{ $t('governance.retryExecution') }}
            </button>
          </article>
        </div>
      </section>
      <nav class="ws-actions">
        <button v-if="offset" :disabled="busy" @click="page(Math.max(0, offset - 100))">
          {{ $t('governance.previousPage') }}</button
        ><button v-if="state.nextOffset !== null" :disabled="busy" @click="page(state.nextOffset)">
          {{ $t('governance.more') }}
        </button>
      </nav>
    </template>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  loadReviewAdmin,
  loadReviewParticipants,
  governanceBase,
  governancePost,
  governancePut,
  type ReviewAdminState,
  type ReviewStage,
  type ReviewGroup,
  type ReviewerPlan,
} from '@/api/governance'
import { listIdentityPeople, type IdentityPerson } from '@/api/identity'
const props = defineProps<{ slug: string }>()
const { t } = useI18n()
const state = ref<ReviewAdminState | null>(null)
const offset = ref(0)
const nodeSearch = ref('')
const people = ref<IdentityPerson[]>([])
const search = ref('')
const personLabel = (person: { name: string; displayName?: string | null }): string =>
  person.displayName && person.displayName !== person.name ? `${person.displayName} (${person.name})` : person.name
const busy = ref(false)
const error = ref('')
const feedback = ref('')
const controller = new AbortController()
const roles = [
  'unit_submitter',
  'library_intake',
  'department',
  'library_final',
  'supervisor',
  'responsible',
] as const
const choices = ['library_intake', 'authors', 'departments', 'library_final'] as const
type Choice = (typeof choices)[number]
const grantForm = reactive({
  personId: '',
  role: 'library_intake',
  nodeId: '',
  endsAt: '',
  notes: '',
})
const revoking = ref('')
const grantMode = ref<'plan' | 'person'>('person')
const planNumber = ref('')
const planUnits = reactive<Record<string, string>>({})
const editingRevision = ref(0)
const requiresUnit = (role: string): boolean => ['unit_submitter', 'department'].includes(role)
const unitRequired = computed(() => requiresUnit(grantForm.role))
const institutionOnly = computed(() => ['supervisor', 'responsible'].includes(grantForm.role))
const revokeNotes = ref('')
const retryNotes = ref('')
const contentType = ref<'paper' | 'degree_thesis'>('paper')
const workflowName = ref('')
const stages = ref<ReviewStage[]>([])
const selectedTask = ref<ReviewAdminState['tasks'][number] | null>(null)
const assignment = reactive({ personId: '', nodeId: '', notes: '' })
const participantTask = ref<ReviewAdminState['tasks'][number] | null>(null)
const participantPeople = ref<Array<{ id: string; name: string }>>([])
const participantNodes = ref<string[]>([])
const participantNotes = ref('')
const restartTask = ref<ReviewAdminState['tasks'][number] | null>(null)
const restartNotes = ref('')
const prepareRestart = (task: ReviewAdminState['tasks'][number]): void => {
  restartTask.value = task
  restartNotes.value = ''
}
const base = (): string => `${governanceBase(props.slug)}/review-governance`
const refresh = async (): Promise<void> => {
  state.value = await loadReviewAdmin(props.slug, controller.signal, offset.value, nodeSearch.value)
}
const page = async (next: number): Promise<void> =>
  perform(async () => {
    offset.value = next
  })
const perform = async (operation: () => Promise<unknown>, reload = true): Promise<void> => {
  if (busy.value) return
  busy.value = true
  error.value = ''
  feedback.value = ''
  try {
    await operation()
    if (reload) await refresh()
  } catch (cause) {
    if (!controller.signal.aborted)
      error.value = cause instanceof Error ? cause.message : t('governance.failed')
  } finally {
    busy.value = false
  }
}
const searchPeople = async (): Promise<void> =>
  perform(async () => {
    people.value = (await listIdentityPeople(props.slug, search.value, 0, controller.signal)).items
    if (!people.value.some(person => person.id === grantForm.personId)) grantForm.personId = ''
  })
const confirmPlan = async (plan: ReviewerPlan): Promise<void> => {
  if (!plan.candidate) return
  const { personId, identifierId, version } = plan.candidate
  await perform(() => governancePost(`${base()}/plans/${plan.id}/confirm`, {personId, identifierId, version, nodeId: plan.nodeId || planUnits[plan.id] || undefined}, controller.signal))
}
const cancelPlan = (id: string): Promise<void> => perform(() => governancePost(`${base()}/plans/${id}/cancel`, {}, controller.signal))
const grant = async (): Promise<void> => {
  if (!grantForm.notes.trim()) return
  if (grantMode.value === 'plan') {
    if (!planNumber.value) return
    return perform(async () => {
      await governancePost(`${base()}/plans`, {internalId: planNumber.value, role: grantForm.role, nodeId: institutionOnly.value ? undefined : grantForm.nodeId || undefined, endsAt: grantForm.endsAt ? new Date(grantForm.endsAt).toISOString() : null, notes: grantForm.notes}, controller.signal)
      planNumber.value = ''
      grantForm.notes = ''
      offset.value = 0
    })
  }
  if (!people.value.some(person => person.id === grantForm.personId && person.is_active) || (unitRequired.value && !grantForm.nodeId)) return
  await perform(async () => {
    await governancePost(
      `${base()}/grants`,
      {
        ...grantForm,
        nodeId: institutionOnly.value ? undefined : grantForm.nodeId || undefined,
        startsAt: new Date().toISOString(),
        endsAt: grantForm.endsAt ? new Date(grantForm.endsAt).toISOString() : null,
      },
      controller.signal,
    )
    grantForm.personId = ''
    grantForm.notes = ''
  })
}
const revoke = async (): Promise<void> =>
  perform(async () => {
    await governancePost(
      `${base()}/grants/${revoking.value}/revoke`,
      { notes: revokeNotes.value },
      controller.signal,
    )
    revoking.value = ''
    revokeNotes.value = ''
  })
const group = (choice: Choice): ReviewGroup =>
  choice === 'authors' || choice === 'departments'
    ? { kind: choice }
    : { kind: 'role', role: choice }
const hasGroup = (step: ReviewStage, choice: Choice): boolean =>
  step.groups.some((item) => item.kind === choice || (item.kind === 'role' && item.role === choice))
const toggleGroup = (step: ReviewStage, choice: Choice): void => {
  step.groups = hasGroup(step, choice)
    ? step.groups.filter(
        (item) => !(item.kind === choice || (item.kind === 'role' && item.role === choice)),
      )
    : [...step.groups, group(choice)]
}
const addStage = (): void => {
  stages.value.push({
    name: t('governance.newStage'),
    groups: [{ kind: 'role', role: 'library_final' }],
    deadlineHours: 168,
  })
}
const fixedUnit = (step: ReviewStage): string => {
  const group = step.groups.find(g => g.kind === 'role' && g.role === 'department')
  return group ? group.nodeId ?? 'pending' : ''
}
const setFixedUnit = (step: ReviewStage, id: string): void => {
  const original = fixedUnit(step)
  step.groups = step.groups.filter(g => !(g.kind === 'role' && g.role === 'department' && (g.nodeId ?? 'pending') === original))
  if (id) step.groups.push({kind:'role', role:'department', ...(id === 'pending' ? {} : { nodeId:id })})
}
const selectWorkflow = (): void => {
  const existing = state.value?.workflows.find(
    (item) => item.key === `governed-${contentType.value}`,
  )
  const draft = state.value?.drafts?.find(item => item.contentType === contentType.value)
  editingRevision.value = draft?.revision ?? 0
  workflowName.value = draft?.definition.name ?? existing?.name ?? t('governance.defaultWorkflow')
  const steps = draft?.definition.steps ?? existing?.steps.map(s => s.resolver_config)
  stages.value = steps
    ? steps.map(step => ({
        ...step,
        groups: step.groups.map((item) => ({ ...item })),
        ccPersonIds: [...(step.ccPersonIds ?? [])],
      }))
    : [
        {
          name: t('governance.roles.library_intake'),
          groups: [group('library_intake')],
          deadlineHours: 168,
        },
        {
          name: t('governance.parallelStage'),
          groups: [group('authors'), group('departments')],
          deadlineHours: 168,
        },
        {
          name: t('governance.roles.library_final'),
          groups: [group('library_final')],
          deadlineHours: 168,
        },
      ]
}
const saveWorkflow = async (draftOnly: boolean): Promise<void> =>
  perform(async () => {
    await governancePut(
      `${base()}/workflows/${contentType.value}`,
      { name: workflowName.value, steps: stages.value, draftOnly, draftRevision: editingRevision.value },
      controller.signal,
    )
    await refresh()
    selectWorkflow()
    feedback.value = t(draftOnly ? 'reviewPlanning.savedDraft' : 'reviewPlanning.published')
  }, false)
const selectParticipants = async (task: ReviewAdminState['tasks'][number]): Promise<void> =>
  perform(async () => {
    const result = await loadReviewParticipants(props.slug, task.caseId, controller.signal)
    participantTask.value = { ...task, versionId: result.versionId }
    participantPeople.value = result.people
    participantNodes.value = []
    participantNotes.value = ''
  })
const saveParticipants = async (): Promise<void> =>
  perform(async () => {
    if (!participantTask.value) return
    await governancePost(
      `${base()}/cases/${participantTask.value.caseId}/participants`,
      {
        versionId: participantTask.value.versionId,
        personIds: participantPeople.value.map((person) => person.id),
        nodeIds: participantNodes.value,
        notes: participantNotes.value,
      },
      controller.signal,
    )
    participantTask.value = null
  })
const selectTask = (task: ReviewAdminState['tasks'][number]): void => {
  selectedTask.value = task
  Object.assign(assignment, {
    personId: task.assignedPersonId ?? task.personId ?? '',
    nodeId: task.nodeId ?? '',
    notes: '',
  })
}
const reassign = async (): Promise<void> =>
  perform(async () => {
    if (!selectedTask.value) return
    await governancePost(
      `${base()}/tasks/${selectedTask.value.id}/reassign`,
      {
        ...assignment,
        nodeId: assignment.nodeId || undefined,
        expectedVersionId: selectedTask.value.versionId,
      },
      controller.signal,
    )
    selectedTask.value = null
  })
const retryNotifications = async (): Promise<void> =>
  perform(() =>
    governancePost(`${base()}/notifications/retry`, { notes: retryNotes.value }, controller.signal),
  )
const retryExecution = async (id: string): Promise<void> =>
  perform(() =>
    governancePost(`${base()}/changes/${id}/retry`, { notes: retryNotes.value }, controller.signal),
  )
const restartRound = async (): Promise<void> =>
  perform(async () => {
    if (!restartTask.value || !restartNotes.value.trim()) return
    await governancePost(
      `${base()}/cases/${restartTask.value.caseId}/reroute`,
      { versionId: restartTask.value.versionId, notes: restartNotes.value },
      controller.signal,
    )
    restartTask.value = null
  })
const reconcileNotifications = async (): Promise<void> =>
  perform(async () => {
    let offset: number | null = 0
    while (offset !== null && !controller.signal.aborted) {
      const result: { nextOffset: number | null } = await governancePost(
        `${base()}/notifications/reconcile`,
        { notes: retryNotes.value, offset },
        controller.signal,
      )
      offset = result.nextOffset
    }
  })
onMounted(async () => {
  await perform(async () => {
    await refresh()
    people.value = (await listIdentityPeople(props.slug, '', 0, controller.signal)).items
    selectWorkflow()
  })
})
onUnmounted(() => controller.abort())
</script>
<style scoped>
.mode-row { border-top: 1px solid var(--ws-line); padding-top: 12px; }
.mode-row p { color: var(--ws-muted); }
.plan-row { display: grid; gap: 6px; border-inline-start: 3px solid var(--ws-line); padding: 8px 14px; margin-block: 10px; }
.plan-row > span { color: var(--ws-muted); }
</style>
