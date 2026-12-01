// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App } from 'vue'
import { createRouter, createWebHistory, RouterView, type Router } from 'vue-router'
import { Modal, Select, Message } from '@arco-design/web-vue'
import i18n from '@/i18n'
import Scholars from '@/views/Scholars.vue'
import ScholarDetail from '@/views/ScholarDetail.vue'
import { getScholar, getScholarDirectory, type ScholarResponse } from '@/api/scholars'
import { ApiError } from '@/api/client'
import { getBasicProfile, saveBasicProfile, type BasicProfile } from '@/api/scholarBasicProfile'

vi.mock('@/api/scholars', () => ({ getScholar: vi.fn(), getScholarDirectory: vi.fn() }))
vi.mock('@/api/scholarBasicProfile', () => ({ getBasicProfile: vi.fn(), saveBasicProfile: vi.fn() }))
vi.mock('@/components/RagChatFloat.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/composables/usePublicConfig', () => ({ usePublicConfig: () => ({ features: ref({ aiChat: false }), paperLibrary: ref({}), scholarTimeline: ref({ generationMode: 'disabled' }) }) }))
vi.mock('@/composables/useAuth', () => ({ useAuth: () => ({ isLoggedIn: loggedIn, canAccessAdmin: admin, token: ref('fixture'), adminAccess: role }) }))
const loggedIn = ref(true)
const admin = ref(true)
const role = ref({ manage_platform: false, manage_institutions: true })
const id = '00000000-0000-4000-8000-000000000001'
const unitId = '00000000-0000-4000-8000-000000000002'
const base: BasicProfile = {
  version: 'a'.repeat(64), title: 'Professor', bio: '', unitNames: [], unitIds: [], officialUnits: ['Engineering'],
  research: [], manual: [], options: [{ id: unitId, label: 'Engineering' }],
}
const details: ScholarResponse = {
  id, name: 'Example', avatar: null, college: [], title: 'Professor', lab: null, lab_slug: null, office: null,
  email: null, phone: null, bio: '', join_year: null, research_directions: [], education: [], achievements: [],
  research_timeline: [], letter_index: 'E', subjects: [], subject_codes: [], createdAt: '', updatedAt: '',
}
let app: App
let router: Router
let edited: boolean
const mount = async (path: string): Promise<void> => {
  window.history.replaceState(null, '', path)
  router = createRouter({ history: createWebHistory(), routes: [{ path: '/scholars', component: Scholars }, { path: '/scholars/:id', component: ScholarDetail }] })
  await router.push(path)
  await router.isReady()
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp({ render: () => h(RouterView) })
  app.use(Modal).use(Select).use(router).use(i18n).mount(root)
  await nextTick()
}
const el = <T extends HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error('Missing ' + selector)
  return element
}
const opened = async (): Promise<void> => {
  await vi.waitFor(() => expect(document.querySelectorAll('.profile-entry')).toHaveLength(1))
  el('.profile-entry').click()
  await vi.waitFor(() => expect(el('#scholar-basic-form')).toBeTruthy())
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(Message, 'success').mockImplementation(() => ({ close: () => undefined }))
  loggedIn.value = true
  admin.value = true
  role.value.manage_institutions = true
  edited = false
  vi.mocked(getBasicProfile).mockResolvedValue(base)
  vi.mocked(getScholar).mockImplementation(async () => ({ ...details, title: edited ? 'New title' : 'Professor' }))
  vi.mocked(getScholarDirectory).mockImplementation(async () => ({
    items: (edited ? ['Other'] : ['Example','Other']).map((name,i) => ({ id: i === 0 && !edited ? id : unitId, name, avatar: null, title:null, units:[], research:[], summary:'', letter:'E' })),
    total: edited ? 1 : 2, page: 1, limit:24, nameOrder:'unicode',
    facets: { units:[{ id:'unassigned', name:'', kind:'unit', parentId:null, count:edited ? 1 : 2 }], subjects:[], letters:[] },
  }))
  vi.mocked(saveBasicProfile).mockImplementation(async () => { edited = true; return base })
})
afterEach(() => {
  app?.unmount()
  router?.options.history.destroy()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('scholar basic information inspection workflow', () => {
  it('opens one editor on the profile, saves the chosen unit and returns to the refreshed original filter', async () => {
    const original = '/scholars?unit=unassigned&q=Example'
    await mount(original)
    await vi.waitFor(() => expect(document.querySelectorAll('.directory-card')).toHaveLength(2))
    expect(document.querySelector('.profile-entry')).toBeNull()
    el('.directory-card .profile-more').click()
    await opened()
    expect(el('#scholar-basic-form').textContent).toContain('人事系统当前任职单位')
    el('.arco-select-view').click()
    await vi.waitFor(() => expect(el('.arco-select-option')).toBeTruthy())
    el('.arco-select-option').click()
    await nextTick()
    expect(el<HTMLButtonElement>('.primary-action').disabled).toBe(false)
    el('.primary-action').click()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(original))
    expect(saveBasicProfile).toHaveBeenCalledWith(id, base.version, { units: [unitId] })
    expect(document.querySelectorAll('.directory-card')).toHaveLength(1)
    expect(el('.directory-card').textContent).toContain('Other')
    expect(getScholarDirectory).toHaveBeenCalledTimes(2)
  })
  it('keeps a direct visitor on the detail page and does not overwrite newer edits', async () => {
    await mount('/scholars/' + id)
    await opened()
    vi.mocked(saveBasicProfile).mockRejectedValueOnce(new ApiError('Conflict', 409, {}))
    const changeTitle = async (): Promise<void> => {
      const input = el<HTMLInputElement>('#basic-title')
      input.value = 'New title'
      input.dispatchEvent(new Event('input', { bubbles:true }))
      await nextTick()
      el('.primary-action').click()
    }
    await changeTitle()
    await vi.waitFor(() => expect(el('[role=alert]').textContent).toContain('资料已更新'))
    el('[role=alert] button').click()
    await vi.waitFor(() => expect(el<HTMLInputElement>('#basic-title').value).toBe(base.title))
    await changeTitle()
    await vi.waitFor(() => expect(el('.scholar-title-badge').textContent).toContain('New title'))
    expect(router.currentRoute.value.path).toBe('/scholars/' + id)
    expect(saveBasicProfile).toHaveBeenLastCalledWith(id, base.version, { title:'New title' })
  })
  it.each(['visitor','reviewer','foreign admin'])('hides the editor from a %s', async kind => {
    loggedIn.value = kind !== 'visitor'
    role.value.manage_institutions = kind === 'foreign admin'
    vi.mocked(getBasicProfile).mockRejectedValue(new ApiError('Forbidden',403,{}))
    await mount('/scholars/' + id)
    await vi.waitFor(() => expect(el('.scholar-name').textContent).toBe('Example'))
    expect(getBasicProfile).toHaveBeenCalledTimes(kind === 'foreign admin' ? 1 : 0)
    expect(document.querySelector('.profile-entry')).toBeNull()
  })
})
