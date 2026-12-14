// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App, type Component } from 'vue'
import { createRouter, createMemoryHistory } from 'vue-router'
import i18n from '@/i18n'
import { useAuth } from '@/composables/useAuth'
import { apiClient } from '@/api/client'
import * as governance from '@/api/governance'
import ReviewTaskDetail from '@/views/ReviewTaskDetail.vue'
import MyReviewTasks from '@/views/MyReviewTasks.vue'
import ReviewChangeForm from '@/components/ReviewChangeForm.vue'
import DirectorySyncPanel from '@/components/DirectorySyncPanel.vue'
import ReviewGovernancePanel from '@/components/ReviewGovernancePanel.vue'
import * as identity from '@/api/identity'

vi.mock('@/api/institutions', () => ({
  getReviewWorkflow: async () => ({ status: 'simple', workflow: null, effective_name: null, has_unit_workflow: false }),
  saveReviewWorkflow: vi.fn(),
}))
vi.mock('@/api/governance', async original => ({ ...await original<typeof import('@/api/governance')>(), loadReviewTask: vi.fn(), loadReviewTasks: vi.fn(), loadReviewApplications: vi.fn(), loadDirectory: vi.fn(), loadReviewAdmin: vi.fn(), governancePost: vi.fn(), governancePut: vi.fn() }))
vi.mock('@/api/identity', async original => ({ ...await original<typeof import('@/api/identity')>(), listIdentityPeople: vi.fn() }))
vi.mock('@/components/IdentityPersonPicker.vue', () => ({ default: { template: '<div />' } }))
let app: App | undefined
const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) { await Promise.resolve(); await nextTick() } }
const mount = async (component: Component, props = {}): Promise<void> => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/reviews', component: MyReviewTasks }, { path: '/reviews/tasks/:taskId', component: ReviewTaskDetail }] })
  await router.push('/reviews/tasks/task-one')
  const root = document.createElement('div'); document.body.append(root)
  app = createApp(component, props); app.use(i18n).use(router).mount(root); await settle()
}
const button = (text: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll('button')].find(item => item.textContent?.includes(text))
  if (!found) throw new Error(`Missing button ${text}`)
  return found
}
const task: governance.ReviewTaskDetail = { id: 'task-one', caseId: 'case-one', kind: 'role', role: 'library_final', status: 'pending', dueAt: null, stage: 'Final review', round: 2, versionId: 'version-fixed', digest: 'digest', canAct: true, history: [], material: { title: 'Published title', proposal: { kind: 'metadata', title: 'Proposed title' } }, previousMaterial: null }
beforeEach(() => {
  vi.restoreAllMocks(); vi.clearAllMocks(); i18n.global.locale.value = 'en-US'
  useAuth().login('fixture-login', 'Example')
  vi.mocked(governance.loadReviewTask).mockResolvedValue(task)
  vi.mocked(governance.loadReviewTasks).mockResolvedValue({ items: [], nextOffset: null })
  vi.mocked(governance.loadReviewApplications).mockResolvedValue({ items: [], nextOffset: null })
  vi.mocked(governance.governancePost).mockResolvedValue(null)
  vi.mocked(governance.governancePut).mockResolvedValue(undefined)
  vi.mocked(identity.listIdentityPeople).mockResolvedValue({ items: [], total: 0 })
})
afterEach(async () => { app?.unmount(); app = undefined; useAuth().logout(); await settle(); document.body.replaceChildren() })

it('shows published/proposed values and sends the immutable version with a decision', async () => {
  await mount(ReviewTaskDetail)
  expect(document.body.textContent).toContain('Published title')
  expect(document.body.textContent).toContain('Proposed title')
  document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
  expect(governance.governancePost).toHaveBeenCalledWith('/v1/reviews/tasks/task-one/decision', { decision: 'approve', notes: '', versionId: 'version-fixed' }, expect.any(AbortSignal))
})
it('CC details explicitly say no review is needed and link back to copies', async () => {
  vi.mocked(governance.loadReviewTask).mockResolvedValue({ ...task, kind: 'cc', role: null, canAct: false, status: 'notified' })
  await mount(ReviewTaskDetail)
  expect(document.querySelector('form')).toBeNull()
  expect(document.body.textContent).toContain('for information only')
  expect(document.querySelector('a[href="/reviews?tab=cc"]')).not.toBeNull()
  expect(document.body.textContent).not.toContain('no longer actionable')
})
it('still explains an unavailable approval task', async () => {
  vi.mocked(governance.loadReviewTask).mockResolvedValue({ ...task, canAct: false })
  await mount(ReviewTaskDetail)
  expect(document.querySelector('form')).toBeNull()
  expect(document.body.textContent).toContain('no longer actionable')
})
it('keeps copies out of the work queue and hides legacy CC deadlines', async () => {
  await mount(MyReviewTasks)
  expect(governance.loadReviewTasks).toHaveBeenCalledWith(0, expect.any(AbortSignal), 'tasks')
  vi.mocked(governance.loadReviewTasks).mockResolvedValueOnce({
    items: [{ ...task, kind: 'cc', canAct: false, status: 'notified', dueAt: '2026-03-02T12:00:00Z' }],
    nextOffset: null,
  })
  button('Copied to me').click()
  await settle()
  expect(governance.loadReviewTasks).toHaveBeenLastCalledWith(0, expect.any(AbortSignal), 'cc')
  expect(document.body.textContent).toContain('for information only')
  expect(document.querySelector('time')).toBeNull()
})
it('unmount cancels task loading', async () => {
  vi.mocked(governance.loadReviewTask).mockImplementation(() => new Promise(() => {}))
  await mount(ReviewTaskDetail)
  const signal = vi.mocked(governance.loadReviewTask).mock.calls[0]![1]!
  app!.unmount(); app = undefined
  expect(signal.aborted).toBe(true)
})
it('switching to applications cancels the previous task list and shows application state', async () => {
  await mount(MyReviewTasks)
  const signal = vi.mocked(governance.loadReviewTasks).mock.calls[0]![1]!
  button('My applications').click(); await settle()
  expect(signal.aborted).toBe(true)
  expect(governance.loadReviewApplications).toHaveBeenCalledWith(0, expect.any(AbortSignal))
  expect(document.body.textContent).toContain('no submitted applications')
})
it('proposal retries retain the same idempotency key and never update canonical endpoints', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ status: 200, headers: new Headers(), data: { data: { canPropose: true, canClaim: false, ownPersonId: 'person', title: 'Original', abstract: '', authors: [] } } })
  const post = vi.spyOn(apiClient, 'post').mockRejectedValueOnce(new Error('Temporary failure')).mockResolvedValueOnce({ status: 200, headers: new Headers(), data: { code: 0 } })
  await mount(ReviewChangeForm, { subjectType: 'paper', subjectId: 'claim' })
  for (let index = 0; index < 2; index++) {
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle()
  }
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[0]![0]).toBe('/v1/reviews/changes')
  expect(new Headers(post.mock.calls[0]![2]?.headers).get('Idempotency-Key')).toBe(new Headers(post.mock.calls[1]![2]?.headers).get('Idempotency-Key'))
  expect(document.body.textContent).toContain('Request submitted')
  expect(document.querySelector('form')).toBeNull()
})
it('anonymous pages do not request or expose proposal controls', async () => {
  useAuth().logout()
  const get = vi.spyOn(apiClient, 'get')
  await mount(ReviewChangeForm, { subjectType: 'paper', subjectId: 'claim' })
  expect(get).not.toHaveBeenCalled()
  expect(document.querySelector('details')).toBeNull()
})

it('candidate and superseded runs cannot be applied; changing writer requires an explicit reason and current revision', async () => {
  vi.mocked(governance.loadDirectory).mockResolvedValue({
    policy: { admissionMode: 'sso', requireAppointment: false }, writer: { sourceId: 'source', credentialId: null, revision: 3 },
    credentials: [{ id: 'candidate-client', name: 'Second connector', directorySourceId: 'candidate' }],
    sources: ['source', 'candidate'].map(id => ({ id, key: id, name: id, enabled: true, authoritative: false, deactivateMissing: false, maxDeactivationPercent: 10, expectedIntervalHours: 24, lastSequence: 0, lastAppliedAt: null, overdue: false })),
    runs: ['source','candidate'].map(id => ({ id, sourceId: id, writerRevision: id === 'source' ? 1 : null, credentialId: null, sequence: 2, status: 'validated', mode: 'incremental', expectedRows: 1, createdCount: 0, updatedCount: 1, deactivatedCount: 0, error: null, createdAt: '' })),
  })
  await mount(DirectorySyncPanel, { slug: 'example' })
  expect(document.querySelector('tbody')?.textContent).not.toContain('Apply validated changes')
  const form = document.querySelector<HTMLFormElement>('details form')!
  const [source, client] = form.querySelectorAll('select')
  source!.value = 'candidate'; source!.dispatchEvent(new Event('change')); await settle()
  client!.value = 'candidate-client'; client!.dispatchEvent(new Event('change')); await settle()
  expect(form.querySelector('button')!.disabled).toBe(true)
  const reason = form.querySelector('input')!
  reason.value = 'Reviewed fictional feed'; reason.dispatchEvent(new Event('input')); await settle()
  form.dispatchEvent(new Event('submit', { cancelable: true })); await settle()
  expect(governance.governancePut).toHaveBeenCalledWith('/v1/institutions/example/directory/writer', { sourceId: 'candidate', credentialId: 'candidate-client', expectedRevision: 3, notes: reason.value }, expect.any(AbortSignal))
})
it('shows an expired selection and recovers an uncertain save by reading, never replaying it', async () => {
  const state: governance.DirectoryState = {
    policy: { admissionMode: 'sso', requireAppointment: false },
    writer: { sourceId: 'official', credentialId: 'retired', revision: 5 },
    credentials: [{ id: 'new', name: 'Replacement', directorySourceId: 'official' }],
    sources: [{ id: 'official', key: 'primary', name: 'Unified roster', enabled: true, authoritative: true,
      deactivateMissing: false, maxDeactivationPercent: 10, expectedIntervalHours: 24, lastSequence: 0, lastAppliedAt: null, overdue: false }],
    runs: [],
  }
  vi.mocked(governance.loadDirectory).mockResolvedValueOnce(state).mockResolvedValue({
    ...state, writer: { sourceId: 'official', credentialId: 'new', revision: 6 },
  })
  vi.mocked(governance.governancePut).mockRejectedValueOnce(new Error('Response lost'))
  await mount(DirectorySyncPanel, { slug: 'example' })
  const form = document.querySelector<HTMLFormElement>('.writer-card form')!
  const client = form.querySelectorAll('select')[1]!
  expect(client.selectedOptions[0]?.textContent).toBe('Previous credential inactive')
  expect(client.selectedOptions[0]?.disabled).toBe(true)
  expect(document.querySelector('.writer-badge')?.textContent).toBe('Automatic writes stopped')
  client.value = 'new'; client.dispatchEvent(new Event('change'))
  const reason = form.querySelector('input')!
  reason.value = 'Verified replacement'; reason.dispatchEvent(new Event('input')); await settle()
  form.dispatchEvent(new Event('submit', { cancelable: true })); await settle()
  expect(form.querySelector('button')!.disabled).toBe(true)
  form.dispatchEvent(new Event('submit', { cancelable: true })); await settle()
  document.querySelector<HTMLButtonElement>('.writer-feedback button')!.click(); await settle()
  expect(governance.governancePut).toHaveBeenCalledTimes(1)
  expect(governance.loadDirectory).toHaveBeenCalledTimes(2)
  expect(document.querySelector('.writer-badge')?.textContent).toBe('Automatic writes allowed')
  expect(document.querySelector('.writer-feedback')).toBeNull()
})
it('directory application requires explicit confirmation and unmount cancels administration requests', async () => {
  vi.mocked(governance.loadDirectory).mockResolvedValue({ policy: { admissionMode: 'sso', requireAppointment: false }, writer: { sourceId: 'source', credentialId: null, revision: 3 }, credentials: [], sources: [{ id: 'source', key: 'source', name: 'Directory', enabled: true, authoritative: false, deactivateMissing: false, maxDeactivationPercent: 10, expectedIntervalHours: 24, lastSequence: 0, lastAppliedAt: null, overdue: false }], runs: [{ id: 'run', writerRevision: 3, credentialId: null, sourceId: 'source', sequence: 1, mode: 'full', status: 'needs_confirmation', expectedRows: 0, createdCount: 0, updatedCount: 0, deactivatedCount: 5, error: null, createdAt: '2026-10-17T00:00:00Z' }] })
  await mount(DirectorySyncPanel, { slug: 'example' })
  button('Apply validated changes').click(); await settle()
  const form = document.querySelector<HTMLFormElement>('.confirmation')!
  expect(form.querySelector<HTMLButtonElement>('button')!.disabled).toBe(true)
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle()
  expect(governance.governancePost).not.toHaveBeenCalled()
  const reason = form.querySelector<HTMLInputElement>('input:not([type="checkbox"])')!
  reason.value = 'Verified complete roster'; reason.dispatchEvent(new Event('input', { bubbles: true }))
  form.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); await settle()
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle()
  expect(governance.governancePost).toHaveBeenCalledWith('/v1/institutions/example/directory/sources/source/runs/run/apply', { confirmDeactivation: true, notes: 'Verified complete roster' }, expect.any(AbortSignal))
  const signal = vi.mocked(governance.loadDirectory).mock.calls[0]![1]!
  app!.unmount(); app = undefined
  expect(signal.aborted).toBe(true)
})

it('review administration shows preprovisioned reviewers, saves the three-stage preset and paginates', async () => {
  vi.mocked(governance.loadReviewAdmin).mockResolvedValue({ nextOffset: 100, executionFailures: [], nodes: [], workflows: [], tasks: [], notifications: [], grants: [{ id: 'grant', personId: 'person', role: 'library_final', nodeId: null, endsAt: null, revokedAt: null, person: { name: 'Reviewer without account', userId: null, is_active: true } }] })
  await mount(ReviewGovernancePanel, { slug: 'example' })
  expect(document.body.textContent).toContain('Not yet signed in')
  expect(document.querySelectorAll('fieldset')).toHaveLength(3)
  expect(button('Activate for future submissions').disabled).toBe(true)
  vi.mocked(governance.governancePost).mockResolvedValueOnce({ digest: 'checked', reviewers: [] })
  button('Check workflow').click()
  await settle()
  button('Activate for future submissions').click()
  await settle()
  expect(vi.mocked(governance.governancePut).mock.calls[0]?.[1]).toMatchObject({ draftOnly: false })
  expect(governance.governancePut).toHaveBeenCalledWith('/v1/institutions/example/review-governance/workflows/paper', expect.objectContaining({ steps: expect.arrayContaining([expect.objectContaining({ groups: [{ kind: 'authors' }, { kind: 'departments' }] })]) }), expect.any(AbortSignal))
  button('More').click(); await settle()
  expect(governance.loadReviewAdmin).toHaveBeenLastCalledWith('example', expect.any(AbortSignal), 100, '')
})

it.each([true, false])('distinguishes in-app copies from external delivery (external: %s)', async (externalInboxEnabled) => {
  vi.mocked(governance.loadReviewAdmin).mockResolvedValue({
    externalInboxEnabled, notifications: [{ status: 'delivered', _count: 3 }],
    nextOffset: null, grants: [], nodes: [], tasks: [], workflows: [], executionFailures: [],
  })
  await mount(ReviewGovernancePanel, { slug: 'example' })
  expect(document.body.textContent?.includes(i18n.global.t('governance.notifications'))).toBe(externalInboxEnabled)
  expect(document.body.textContent?.includes('External inbox configured')).toBe(externalInboxEnabled)
  expect(document.body.textContent).toContain(i18n.global.t('governance.executionFailures'))
  expect(document.body.textContent?.includes('Accepted by external inbox')).toBe(externalInboxEnabled)
  expect(document.body.textContent?.includes(i18n.global.t('governance.retryNotifications'))).toBe(externalInboxEnabled)
})
it('preserves CC outside the search page and invalidates the checked preview on removal', async () => {
  const stage: governance.ReviewStage = {
    name: 'Final', groups: [{ kind: 'role', role: 'library_final' }], deadlineHours: 24, ccPersonIds: ['person-25'],
  }
  vi.mocked(governance.loadReviewAdmin).mockResolvedValue({
    ccRecipients: [{ id: 'person-25', name: 'Observer', internalId: null, linked: true, active: true }],
    nextOffset: null, grants: [], nodes: [], tasks: [], notifications: [], executionFailures: [],
    workflows: [{ name: 'Workflow', key: 'governed-paper', steps: [{ resolver_config: stage }] }],
    modes: [{ contentType: 'paper', mode: 'governed', pending: 0 }],
  })
  await mount(ReviewGovernancePanel, { slug: 'example' })
  expect(document.querySelector('.live-stages')?.textContent).toContain('Observer')
  expect(document.querySelector('.cc-chips')?.textContent).toContain('Observer')
  expect(document.querySelector('fieldset select[multiple]')).toBeNull()
  vi.mocked(governance.governancePost).mockResolvedValueOnce({ digest: 'abc', reviewers: [] })
  button('Check workflow').click()
  await settle()
  expect(document.querySelector('.check-preview')?.textContent).toContain('Observer')
  expect(button('Activate for future submissions').disabled).toBe(false)
  document.querySelector<HTMLButtonElement>('.cc-remove')!.click()
  await settle()
  expect(button('Activate for future submissions').disabled).toBe(true)
  expect(document.querySelector('.check-preview')).toBeNull()
  expect(stage.ccPersonIds).toEqual(['person-25'])
})
it('distinguishes the active paper mode from the thesis mode and prevents unscoped unit grants', async () => {
  vi.mocked(governance.loadReviewAdmin).mockResolvedValue({nextOffset:null,grants:[],nodes:[{id:'u',name:'Example Institute'}],workflows:[],tasks:[],notifications:[],executionFailures:[],modes:[{contentType:'paper',mode:'simple',pending:1},{contentType:'degree_thesis',mode:'governed',pending:0}]})
  await mount(ReviewGovernancePanel,{slug:'example'})
  expect(document.body.textContent).toContain('Single-stage content review')
  expect(document.querySelector('a[href*="status=pending_review"]')).not.toBeNull()
  const role=[...document.querySelectorAll('select')].find(select=>[...select.options].some(o=>o.value==='unit_submitter'))!
  role.value = 'supervisor'
  role.dispatchEvent(new Event('change'))
  await settle()
  expect(role.closest('form')!.querySelector('option[value="u"]')).toBeNull()
  role.value='unit_submitter';role.dispatchEvent(new Event('change'));await settle()
  expect(role.closest('form')!.querySelector('select[required] option[value=""]:disabled')).not.toBeNull()
  role.closest('form')!.dispatchEvent(new Event('submit',{cancelable:true}));await settle()
  expect(governance.governancePost).not.toHaveBeenCalled()
})
it('keeps an unmatched ID out of grants and saves a draft without enabling the workflow', async () => {
  const state: governance.ReviewAdminState = {plans:[{id:'plan',internalId:'0017',role:'library_final',nodeId:null,endsAt:null,notes:'Pilot',candidate:null}],drafts:[{contentType:'paper',revision:3,definition:{name:'Saved pilot',steps:[{name:'Final',groups:[{kind:'role',role:'library_final'}],deadlineHours:24}]}}],nextOffset:null,grants:[],workflows:[],nodes:[],tasks:[],notifications:[],executionFailures:[]}
  vi.mocked(governance.loadReviewAdmin).mockResolvedValue(state)
  await mount(ReviewGovernancePanel,{slug:'example'})
  expect(document.querySelector('.plan-row')?.textContent).toContain('Awaiting roster match')
  expect(document.querySelector('.plan-row')?.textContent).not.toContain('Confirm this person')
  const method = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value==='plan'))!
  method.value='plan'; method.dispatchEvent(new Event('change')); await settle()
  const form = button('Save pending assignment').closest('form')!
  const inputs=form.querySelectorAll<HTMLInputElement>('input:not([type="datetime-local"])')
  for(const [index,value] of ['0008','Approved staffing'].entries()){
    inputs[index]!.value=value;inputs[index]!.dispatchEvent(new Event('input'))
  }
  form.dispatchEvent(new Event('submit',{cancelable:true}));await settle()
  expect(governance.governancePost).toHaveBeenCalledWith('/v1/institutions/example/review-governance/plans',expect.objectContaining({internalId:'0008'}),expect.any(AbortSignal))
  button('Save draft only').click();await settle()
  expect(governance.governancePut).toHaveBeenCalledWith('/v1/institutions/example/review-governance/workflows/paper',expect.objectContaining({name:'Saved pilot',draftOnly:true,draftRevision:3}),expect.any(AbortSignal))
})

it('resumes only the selected thesis draft and blocks activation without a unit', async () => {
  const steps: governance.ReviewStage[] = [
    { name: 'Department check', groups: [{ kind: 'role', role: 'department' }], deadlineHours: 168 },
    { name: 'Final check', groups: [{ kind: 'role', role: 'library_final' }], deadlineHours: 168 },
  ]
  vi.mocked(governance.loadReviewAdmin).mockResolvedValue({
    nextOffset: null, grants: [], workflows: [], nodes: [], tasks: [], notifications: [], executionFailures: [],
    drafts: [
      { contentType: 'degree_thesis', revision: 2, definition: { name: 'Thesis pilot', steps } },
      { contentType: 'paper', revision: 9, definition: { name: 'Other pilot', steps: [steps[1]!] } },
    ],
  })
  await mount(ReviewGovernancePanel, { slug: 'example', contentType: 'degree_thesis' })
  const draft = document.querySelector('.draft-preview')!
  expect(draft.textContent).toContain('Not active')
  expect(draft.textContent).toContain('Department check → Final check')
  expect(document.querySelector('.workflow-panel')?.textContent).not.toContain('Department check')
  button('Continue editing draft').click()
  await settle()
  const form = button('Save draft only').closest('form')!
  expect(form.closest('details')!.open).toBe(true)
  expect(form.querySelector<HTMLButtonElement>('.ws-primary')!.disabled).toBe(true)
  form.querySelector<HTMLButtonElement>('.ws-primary')!.click()
  await settle()
  expect(governance.governancePut).not.toHaveBeenCalled()
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
  expect(governance.governancePut).toHaveBeenCalledTimes(1)
  expect(governance.governancePut).toHaveBeenCalledWith(
    '/v1/institutions/example/review-governance/workflows/degree_thesis',
    expect.objectContaining({ name: 'Thesis pilot', draftRevision: 2, draftOnly: true }), expect.any(AbortSignal),
  )
})

it('uses a matched plan in a thesis stage without a general grant and rechecks edits before activation', async () => {
  const stage: governance.ReviewStage = {
    name: 'Library', groups: [{ kind: 'role', role: 'library_final' }], deadlineHours: 24,
  }
  vi.mocked(governance.loadReviewAdmin).mockResolvedValue({
    nextOffset: null, grants: [], nodes: [], tasks: [], notifications: [], executionFailures: [],
    modes: [{ contentType: 'degree_thesis', mode: 'governed', pending: 0 }],
    assignedReviewers: [{ id: 'old', personId: 'current', name: 'Current reviewer', linked: false, active: true }],
    workflows: [{ key: 'governed-degree_thesis', name: 'Current', steps: [{ resolver_config: {
      ...stage, groups: [{ kind: 'designated', role: 'library_final', grantId: 'old', personId: 'current' }],
    } }] }],
    drafts: [{ contentType: 'degree_thesis', revision: 2, definition: { name: 'New workflow', steps: [stage] } }],
    plans: [{ id: 'plan', internalId: 'TEST', role: 'library_final', nodeId: null, endsAt: null,
      notes: 'Pilot', candidate: { personId: 'new', name: 'New reviewer', identifierId: 'test', version: 1 } }],
  })
  await mount(ReviewGovernancePanel, { slug: 'example', contentType: 'degree_thesis' })
  expect(document.querySelector('.live-stages')?.textContent).toContain('Current reviewer')
  expect(document.querySelector('.live-stages')?.textContent).toContain('Must sign in')
  button('Use for Degree thesis').click()
  await settle()
  expect(governance.governancePost).not.toHaveBeenCalled()
  expect(document.querySelector('.assignment-person')?.textContent).toContain('New reviewer')
  const preview = { digest: 'preview', reviewers: [{ name: 'New reviewer', order: 1, linked: true }] }
  vi.mocked(governance.governancePost).mockResolvedValueOnce(preview).mockResolvedValueOnce({ ...preview, digest: 'fresh' })
  button('Check workflow').click()
  await settle()
  const activate = button('Activate for future submissions')
  expect(activate.disabled).toBe(false)
  const name = activate.form!.querySelector('input')!
  name.value = 'Changed'
  name.dispatchEvent(new Event('input'))
  await settle()
  expect(activate.disabled).toBe(true)
  button('Check workflow').click()
  await settle()
  activate.click()
  await settle()
  const path = '/v1/institutions/example/review-governance/workflows/degree_thesis'
  expect(vi.mocked(governance.governancePost).mock.calls.map(([url]) => url)).toEqual([path + '/check', path + '/check'])
  expect(governance.governancePut).toHaveBeenCalledWith(path, expect.objectContaining({
    checkedDigest: 'fresh', draftRevision: 2, draftOnly: false, name: 'Changed',
    steps: [expect.objectContaining({ groups: [expect.objectContaining({ kind: 'designated', personId: 'new', role: 'library_final' })] })],
  }), expect.any(AbortSignal))
})

it('distinguishes request failures from an empty review queue and retries the same read', async () => {
  vi.mocked(governance.loadReviewTasks).mockRejectedValueOnce(new Error('Temporary outage'))
  await mount(MyReviewTasks)
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Temporary outage')
  expect(document.querySelector('.ws-empty')).toBeNull()
  button(i18n.global.t('adminHome.retry')).click()
  await settle()
  expect(document.querySelector('.ws-empty')?.textContent).toContain(i18n.global.t('governance.noTasks'))
  expect(governance.governancePost).not.toHaveBeenCalled()
})
