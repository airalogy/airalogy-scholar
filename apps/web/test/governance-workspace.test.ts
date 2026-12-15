// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import AdminGovernance from '@/views/AdminGovernance.vue'
import i18n from '@/i18n'
import { getReviewWorkflow } from '@/api/institutions'
import { getMyProfile, type UserProfile } from '@/api/users'
import { loadDirectory, loadReviewAdmin, loadReviewMail, governancePost } from '@/api/governance'
import { loadConnectors } from '@/api/connectors'
import { personnelGet } from '@/api/personnel-governance'
import { listIdentityPeople } from '@/api/identity'

vi.mock('@/api/institutions', () => ({ getReviewWorkflow: vi.fn(), saveReviewWorkflow: vi.fn() }))
vi.mock('@/api/users', () => ({ getMyProfile: vi.fn() }))
vi.mock('@/api/governance', async (original) => ({
  ...(await original<typeof import('@/api/governance')>()),
  loadDirectory: vi.fn(),
  loadReviewAdmin: vi.fn(),
  loadReviewMail: vi.fn(),
  governancePost: vi.fn(),
}))
vi.mock('@/api/connectors', async (original) => ({
  ...(await original<typeof import('@/api/connectors')>()),
  loadConnectors: vi.fn(),
}))
vi.mock('@/api/identity', async (original) => ({
  ...(await original<typeof import('@/api/identity')>()),
  listIdentityPeople: vi.fn(),
}))
vi.mock('@/api/personnel-governance', async (original) => ({
  ...(await original<typeof import('@/api/personnel-governance')>()),
  personnelGet: vi.fn(),
}))
vi.mock('@/components/ReviewFlow.vue', () => ({ default: { template: '<div />' } }))
const base = '/admin/governance'
const fixture = (role: string): UserProfile =>
  ({
    admin_access: { manage_platform: role === 'platform' },
    institution_memberships: [{ slug: 'example-university', role }],
  }) as UserProfile
const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve()
    await nextTick()
  }
}
let app: App | undefined
const open = async (path: string): Promise<Router> => {
  const placeholder = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/admin/governance', component: AdminGovernance },
      {
        name: 'AdminInstitutionMembers',
        path: '/admin/members',
        component: placeholder,
      },
      { path: '/admin', component: placeholder },
    ],
  })
  await router.push(path)
  app = createApp({ template: '<router-view />' })
  const el = document.createElement('div')
  document.body.append(el)
  app.use(i18n).use(router).mount(el)
  await settle()
  return router
}
beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en-US'
  vi.mocked(getMyProfile).mockResolvedValue(fixture('owner'))
  vi.mocked(getReviewWorkflow).mockResolvedValue({ status: 'simple', has_unit_workflow: false, effective_name: null, workflow: null })
  vi.mocked(loadDirectory).mockResolvedValue({
    writer: { sourceId: null, credentialId: null, revision: 0 }, credentials: [],
    policy: { admissionMode: 'sso', requireAppointment: false },
    sources: [],
    runs: [],
  })
  vi.mocked(loadConnectors).mockResolvedValue([])
})
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})
it.each(['owner', 'platform'])(
  '%s has seven shareable views and an active default for invalid links',
  async (role) => {
    vi.mocked(getMyProfile).mockResolvedValue(fixture(role))
    const router = await open(base + '?tab=bad')
    expect(document.querySelectorAll('.ws-tabs a')).toHaveLength(7)
    expect(document.querySelector('[aria-current=page]')?.textContent).toContain(
      i18n.global.t('governance.directory'),
    )
    expect(document.querySelector('input[type=file]')).toBeNull()
    expect(document.body.textContent).toContain(i18n.global.t('workspace.sourceHint'))
    await router.push(base + '?tab=integrations')
    await settle()
    expect(document.querySelector('[aria-current=page]')?.textContent).toContain('Data connections')
    expect(document.body.textContent).toContain(i18n.global.t('workspace.newConnection'))
  },
)
it('allows an institution admin to configure email separately without viewing workflow grants', async () => {
  vi.mocked(getMyProfile).mockResolvedValue(fixture('admin'))
  const settings = { host: 'smtp.example.invalid', port: 465 as const, username: 'sender', sender: 'sender@example.invalid',
    revision: 'version', testedAt: new Date().toISOString(), tasks: true, copies: false, reminders: false, enabled: false }
  const state = { settings, ready: true, hosts: [settings.host], usable: true, counts: { sent: 2 } }
  vi.mocked(loadReviewMail).mockResolvedValueOnce(state).mockResolvedValue({ ...state, settings: { ...settings, enabled: true, copies: true } })
  vi.mocked(governancePost).mockResolvedValue(null)
  await open(base + '?tab=mail')
  expect(document.body.textContent).toContain('Tested · Off')
  expect(document.querySelector('input[type=password]')).toBeNull()
  expect(loadReviewAdmin).not.toHaveBeenCalled()
  const boxes = document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')
  boxes[1]!.click()
  await settle()
  document.querySelector<HTMLButtonElement>('.mail-panel .ws-primary')!.click()
  await settle()
  expect(governancePost).toHaveBeenCalledWith(expect.stringMatching(/review-mail\/settings$/), {
    revision: 'version', tasks: true, copies: true, reminders: false, enabled: true,
  }, expect.any(AbortSignal))
  expect(document.body.textContent).toContain('Enabled')
  document.querySelector<HTMLButtonElement>('.mail-panel header button')!.click()
  await settle()
  const password = document.querySelector<HTMLInputElement>('input[type=password]')!
  expect(password.value).toBe('')
  expect(password.required).toBe(false)
  const sender = document.querySelector<HTMLInputElement>('input[type=email]')!
  sender.value = 'other@example.invalid'
  sender.dispatchEvent(new Event('input'))
  await settle()
  expect(password.required).toBe(true)
})
it('does not offer SMTP setup or sending without deployment prerequisites', async () => {
  vi.mocked(loadReviewMail).mockResolvedValue({ settings: null, ready: false, usable: false, hosts: [], counts: {} })
  await open(base + '?tab=mail')
  expect(document.body.textContent).toContain('Setup required')
  expect(document.querySelector('.mail-panel button')).toBeNull()
  expect(governancePost).not.toHaveBeenCalled()
})
it('keeps the ordinary admin on the requested type without exposing grants or reviewer records', async () => {
  vi.mocked(getMyProfile).mockResolvedValue(fixture('admin'))
  const router = await open(base + '?tab=review&content=degree_thesis')
  expect(getReviewWorkflow).toHaveBeenCalledWith('example-university', 'degree_thesis')
  expect(document.querySelector('.workflow-panel .edit-btn')).not.toBeNull()
  const picker = document.querySelector<HTMLSelectElement>('.workflow-kind')!
  picker.value = 'paper'
  picker.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(router.currentRoute.value.query.content).toBe('paper'))
  await settle()
  expect(getReviewWorkflow).toHaveBeenLastCalledWith('example-university', 'paper')
  expect(loadReviewAdmin).not.toHaveBeenCalled()
  expect(listIdentityPeople).not.toHaveBeenCalled()
  expect(document.querySelector('.mode-settings')).toBeNull()
})

it.each(['', '?tab=integrations'])(
  'ordinary admin only loads monitoring, including legacy URL %s',
  async (query) => {
    vi.mocked(getMyProfile).mockResolvedValue(fixture('admin'))
    await open(base + query)
    expect(loadConnectors).toHaveBeenCalledOnce()
    expect([...document.querySelectorAll('.ws-tabs a')].map(link => new URL((link as HTMLAnchorElement).href).searchParams.get('tab'))).toEqual(['people','review','mail','integrations'])
    expect(document.querySelector('form')).toBeNull()
    expect(loadDirectory).not.toHaveBeenCalled()
    expect(loadReviewAdmin).not.toHaveBeenCalled()
    expect(personnelGet).not.toHaveBeenCalled()
    expect(listIdentityPeople).not.toHaveBeenCalled()
  },
)
it.each(['member', 'different institution', 'verification failure'])(
  'does not mount a panel for %s',
  async (role) => {
    if (role === 'verification failure')
      vi.mocked(getMyProfile).mockRejectedValue(new Error('offline'))
    else if (role === 'different institution')
      vi.mocked(getMyProfile).mockResolvedValue({
        ...fixture('owner'), institution_memberships: [{ slug: 'elsewhere', role: 'owner' }],
      } as UserProfile)
    else vi.mocked(getMyProfile).mockResolvedValue(fixture('member'))
    await open(base)
    expect(document.querySelector('[role=alert]')).not.toBeNull()
    expect(loadDirectory).not.toHaveBeenCalled()
    expect(loadConnectors).not.toHaveBeenCalled()
  },
)
it('distinguishes a connection read error from an unregistered adapter and retries read-only', async () => {
  vi.mocked(loadConnectors).mockRejectedValueOnce(new Error('offline')).mockResolvedValue([])
  await open(base + '?tab=integrations')
  expect(document.querySelector('[role=alert]')?.textContent).toContain(
    i18n.global.t('connectors.loadError'),
  )
  expect(document.querySelector('.ws-empty')).toBeNull()
  document.querySelector<HTMLButtonElement>('.ws-intro button')!.click()
  await settle()
  expect(document.querySelector('.ws-empty')?.textContent).toContain(
    i18n.global.t('workspace.newConnection'),
  )
})
