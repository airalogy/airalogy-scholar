// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref, type App } from 'vue'
import { getMyProfile, type UserProfile } from '@/api/users'
import { EMPTY_ADMIN_ACCESS } from '@/utils/adminAccess'
import { getInstitution } from '@/api/institutions'
import { listAuthInstitutions, type AuthInstitutionItem } from '@/api/auth'
import { useSiteInstitution } from '@/composables/useSiteInstitution'
import { useSubmissionInstitution } from '@/composables/useSubmissionInstitution'
import i18n from '@/i18n'
import LoginModal from '@/components/LoginModal.vue'
import { listAcademicSubjects } from '@/api/academic-subjects'
import AdminAcademicSubjects from '@/views/AdminAcademicSubjects.vue'
import ThesisEditor from '@/views/ThesisEditor.vue'

const loadError = ref('')
vi.mock('@/composables/usePublicConfig', () => ({
  usePublicConfig: () => ({
    publicConfig: ref({ institution: { slug: 'site' } }), loadError,
    auth: ref({ enableInstitutionLogin: true }),
    branding: ref({ appName: 'Example Scholar' }),
    defaultHomePath: ref('/papers'),
  }),
}))
vi.mock('@/composables/useAuth', () => ({ useAuth: () => ({ login: vi.fn() }) }))
const query = ref<{ scope?: string }>({})
vi.mock('vue-router', () => ({ useRoute: () => ({ params: {}, query: query.value }), useRouter: () => ({}) }))
vi.mock('@/api/academic-subjects', () => ({ listAcademicSubjects: vi.fn() }))
vi.mock('@/api/users', () => ({ getMyProfile: vi.fn() }))
vi.mock('@/api/institutions', () => ({ getInstitution: vi.fn() }))
vi.mock('@/api/auth', () => ({ listAuthInstitutions: vi.fn() }))

const membership = { id: 'school', slug: 'site', name: 'Example University', role: 'member', can_review_content: false, can_import_data: false }
const lab = { id: 'lab', name: 'Lab', slug: 'lab', college: null, location: null, memberCount: 0 }
const profile = (platformRole = 'member'): UserProfile => ({
  id: 'account', username: 'tester', name: 'Example', email: 'test@example.org', phone: null,
  avatar: null, avatar_url: null, gender: null, grade: null, degree: null, college: null,
  major: null, laboratory: null, bio: null, research_interests: null, project_experiences: [], publications: [],
  admin_access: EMPTY_ADMIN_ACCESS, manageable_labs: [], institution_identity: null, institution_papers: [],
  platform_role: platformRole,
  institution_memberships: [{ ...membership, slug: 'other', id: 'other', role: 'admin' }],
  manageable_institutions: [],
  lab_memberships: [
    { ...lab, role: 'member', institutionId: 'school' },
    { ...lab, role: 'member', id: 'foreign', institutionId: 'other' },
  ],
})
const sso: AuthInstitutionItem = {
  slug: 'site', name: 'Example University', isDefault: false,
  allowedMethods: ['sso'], ssoAuthorizePath: '/api/auth/institution-sso/authorize',
}
let app: App | undefined
let host: HTMLElement

beforeEach(() => {
  vi.resetAllMocks()
  loadError.value = ''
  host = document.createElement('div')
  vi.mocked(getInstitution).mockResolvedValue({
    ...membership, labs: [lab, { ...lab, id: 'foreign' }],
    summary: null, website: null, labCount: 2, memberCount: 1,
    access: {
      platform_role: 'member', institution_role: 'member', can_edit_content: false,
      can_manage_members: false, can_review_content: false, can_import_data: false,
    },
  })
})
afterEach(() => { app?.unmount(); app = undefined })

const openLogin = async (items: AuthInstitutionItem[]): Promise<void> => {
  vi.mocked(listAuthInstitutions).mockResolvedValue(items)
  app = createApp(LoginModal, { visible: true }).use(i18n)
  app.component('AModal', { template: '<div><slot /></div>' })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('.oauth-authorize-btn, .token-row, .login-error')).not.toBeNull())
  await nextTick()
}

it('offers only the configured SSO, without an institution field or inactive activation button', async () => {
  await openLogin([{ ...sso, slug: 'other', isDefault: true, name: 'Unrelated' }, sso])
  expect(host.querySelector('.oauth-authorize-btn')?.textContent).toContain(sso.name)
  expect(host.querySelector('.institution-select, .institution-static, .login-submit-btn, .token-row')).toBeNull()
  expect(host.textContent).not.toContain('Unrelated')
})

it('keeps the activation token available when enabled', async () => {
  await openLogin([{ ...sso, allowedMethods: ['provision_token'] }])
  expect(host.querySelector('.token-row')).not.toBeNull()
  expect(host.querySelector('.oauth-authorize-btn')).toBeNull()
})

it('does not offer a different school when the configured login is missing', async () => {
  await openLogin([{ ...sso, slug: 'other', isDefault: true }])
  expect(host.querySelector('.oauth-authorize-btn, .token-row')).toBeNull()
  expect(host.querySelector('.login-error')).not.toBeNull()
})

it('does not substitute a default institution on config failure or accept ambiguous matches', async () => {
  const site = useSiteInstitution()
  expect(site.match([sso, sso])).toBeUndefined()
  loadError.value = 'unavailable'
  expect(site.match([sso])).toBeUndefined()
  expect(site.canManage(profile('platform_admin'))).toBe(false)
  expect(await useSubmissionInstitution().resolveInstitution(profile('platform_admin'))).toBeNull()
  expect(getInstitution).not.toHaveBeenCalled()
})

it('only offers labs in the current membership and preserves the admin submission path', async () => {
  const { resolveInstitution } = useSubmissionInstitution()
  const user = profile()
  expect(await resolveInstitution(user)).toBeNull()
  user.institution_memberships.push(membership)
  const member = await resolveInstitution(user)
  expect(member?.id).toBe('school')
  expect(await member?.loadLabs()).toEqual([lab])
  const admin = await resolveInstitution(profile('platform_admin'))
  expect(admin?.id).toBe('school')
  expect(await admin?.loadLabs()).toHaveLength(2)
  expect(getInstitution).toHaveBeenCalledWith('site')
})

it.each([false, true])('requires current membership for a thesis submission (member: %s)', async (isMember) => {
  const user = profile()
  if (isMember) user.institution_memberships.push(membership)
  vi.mocked(getMyProfile).mockResolvedValue(user)
  app = createApp(ThesisEditor).use(i18n)
  app.component('RouterLink', { template: '<a><slot /></a>' })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector(isMember ? 'form' : '[role="alert"]')).not.toBeNull())
  expect(Boolean(host.querySelector('form'))).toBe(isMember)
  expect(Boolean(host.querySelector('[role="alert"]'))).toBe(!isMember)
  expect(host.querySelector('.field-static-value')).toBeNull()
  expect(host.textContent).not.toContain(membership.name)
})

const openCatalog = async (user: UserProfile): Promise<void> => {
  vi.mocked(getMyProfile).mockResolvedValue(user)
  vi.mocked(listAcademicSubjects).mockResolvedValue([])
  query.value = {}
  app = createApp(AdminAcademicSubjects).use(i18n)
  for (const name of ['RouterLink', 'AButton']) app.component(name, { template: '<span><slot /></span>' })
  for (const name of ['AModal', 'AForm', 'AFormItem', 'AInput', 'ASelect', 'AOption', 'ATextarea', 'AInputNumber', 'ACheckbox']) {
    app.component(name, { render: (): null => null })
  }
  app.mount(host)
  await vi.waitFor(() => expect(listAcademicSubjects).toHaveBeenCalled())
}

it('opens the local catalog directly for a site manager', async () => {
  const manager = profile()
  manager.manageable_institutions = [{ ...membership, role: 'admin' }]
  await openCatalog(manager)
  expect(host.querySelector('.catalog-tabs, #subject-scope')).toBeNull()
  expect(listAcademicSubjects).toHaveBeenCalledWith({ institutionSlug: 'site', includeInactive: true })
})

it('keeps the platform catalog distinct from site extensions without accepting arbitrary slugs', async () => {
  await openCatalog(profile('platform_admin'))
  expect(listAcademicSubjects).toHaveBeenCalledWith({ institutionSlug: undefined, includeInactive: true })
  expect(host.querySelector('.catalog-tabs')).not.toBeNull()
  query.value.scope = 'institution'
  await nextTick()
  expect(listAcademicSubjects).toHaveBeenLastCalledWith({ institutionSlug: 'site', includeInactive: true })
  query.value.scope = 'other-school'
  await nextTick()
  expect(listAcademicSubjects).toHaveBeenCalledTimes(2)
  expect(host.querySelector('.state-card--error')).not.toBeNull()
})
