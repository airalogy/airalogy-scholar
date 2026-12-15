// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import router from '@/router'
import { FULL_ADMIN_ACCESS, EMPTY_ADMIN_ACCESS } from '@/utils/adminAccess'

// Exercise the real router and its guards without compiling every lazy-loaded
// workspace tree. The page suites separately mount and exercise the actual views.
vi.mock('@/views/AdminInstitutionContent.vue', () => ({ default: {} }))
vi.mock('@/views/AdminInstitutionMembers.vue', () => ({ default: {} }))
vi.mock('@/views/AdminGovernance.vue', () => ({ default: {} }))
vi.mock('@/views/AdminAcademicSubjects.vue', () => ({ default: {} }))
vi.mock('@/views/AdminAccessDenied.vue', () => ({ default: {} }))
vi.mock('@/views/Papers.vue', () => ({ default: {} }))
vi.mock('@/views/OutputCatalogue.vue', () => ({ default: {} }))

const state = vi.hoisted(() => ({ loggedIn: true, admin: true }))
vi.mock('@/composables/usePublicConfig', () => ({
  ensurePublicConfigLoaded: async () => {},
  getCurrentPublicConfig: () => ({
    navigation: { defaultHomePath: '/papers', legacyInstitutionSlugs: ['示例大学'] },
    paperLibrary: { defaultPath: '/papers' },
    institution: { slug: 'demo' },
    contentAccess: 'public', features: {}, managementMode: 'self_hosted',
  }),
}))
vi.mock('@/composables/useAuth', () => ({
  useAuth: () => ({
    isLoggedIn: { value: state.loggedIn }, adminAccessResolved: { value: true },
    adminAccess: { value: state.admin ? FULL_ADMIN_ACCESS : EMPTY_ADMIN_ACCESS },
  }),
}))

beforeEach(() => {
  state.admin = true
  state.loggedIn = true
})

it.each([
  ['/admin/institutions/demo', '/admin/institution'],
  ['/admin/institutions/demo/members', '/admin/members'],
  ['/admin/institutions/示例大学/governance?tab=review&content=degree_thesis#stage', '/admin/governance?tab=review&content=degree_thesis#stage'],
  ['/institutions/示例大学/papers?q=abc&page=4', '/papers?q=abc&page=4'],
  ['/institutions/demo/colleges/science/papers', '/colleges/science/papers'],
  ['/institutions/demo/output-catalogue', '/output-catalogue'],
  ['/admin/academic-subjects?institution=示例大学', '/admin/academic-subjects?scope=institution'],
])('canonicalizes %s without losing scope or selection', async (old, expected) => {
  await router.push(encodeURI(old))
  expect(router.currentRoute.value.fullPath).toBe(expected)
})
it('denies arbitrary slugs and checks permissions again for a known alias', async () => {
  await router.push('/admin/institutions/elsewhere/governance')
  expect(router.currentRoute.value.name).toBe('AdminAccessDenied')
  state.admin = false
  await router.push('/admin/institutions/示例大学/members')
  expect(router.currentRoute.value.name).toBe('AdminAccessDenied')
  expect(router.currentRoute.value.query.from).toBe('/admin/members')
})
it('requests sign-in with the short return URL', async () => {
  state.loggedIn = false
  const event = vi.fn()
  window.addEventListener('auth:unauthorized', event, { once: true })
  await router.push('/admin/institutions/demo/governance?tab=review&content=degree_thesis')
  expect(event).toHaveBeenCalledWith(expect.objectContaining({
    detail: { returnTo: '/admin/governance?tab=review&content=degree_thesis' },
  }))
})
