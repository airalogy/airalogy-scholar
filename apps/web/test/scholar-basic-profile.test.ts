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
import { listPapers, type PaperListResponse } from '@/api/papers'
import { getBasicProfile, saveBasicProfile, type BasicProfile } from '@/api/scholarBasicProfile'

vi.mock('@/api/scholars', () => ({ getScholar: vi.fn(), getScholarDirectory: vi.fn() }))
vi.mock('@/api/scholarBasicProfile', () => ({ getBasicProfile: vi.fn(), saveBasicProfile: vi.fn() }))
vi.mock('@/api/papers', () => ({ listPapers: vi.fn() }))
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
  vi.mocked(listPapers).mockResolvedValue({
    items: [], total: 0,
    statusTotals: { draft: 0, not_submitted: 0, pending_review: 0, changes_requested: 0, approved: 0, archived: 0 },
  })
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
  it('keeps multiple units and research separate, showing the overview before AI', async () => {
    vi.mocked(getScholar).mockResolvedValueOnce({
      ...details, college: ['Science', 'Engineering', 'Science'], bio: 'Research biography',
      research_directions: [{ name: 'Topic', description: 'Related work' }],
      avatar: 'javascript:alert(1)',
      achievements: [{ label: 'Past', phase: 'before', years: [] }],
    })
    await mount('/scholars/' + id)
    await vi.waitFor(() => expect(el('#profile-overview').textContent).toContain('Research biography'))
    expect(el('#profile-overview').style.display).not.toBe('none')
    expect(el('#profile-timeline').style.display).toBe('none')
    expect(Array.from(document.querySelectorAll('.affiliations li'), item => item.textContent)).toEqual(['Science', 'Engineering'])
    expect(el('.portrait').tagName).toBe('SPAN')
    expect(document.querySelector('.scholar-generation-button')).toBeNull()
  })

  it('shows approved works first without a biography and keeps AI sources out of the paper count', async () => {
    vi.mocked(getScholar).mockResolvedValueOnce({
      ...details, research_timeline: [{
        period_start_year: 2020, period_end_year: 2024, focus_summary: 'Generated text', focus_tags: [],
        paper_count: 42, papers_with_abstract: 42, papers_without_abstract: 0,
        source_papers: [{ title: 'Source', year: 2020, doi: null, has_abstract: true, source_status: 'ok' }],
      }],
    })
    vi.mocked(listPapers).mockResolvedValueOnce({
      total: 1, items: [{ id: 'abc', title: 'Visible publication', publish_year: 2024 }],
    } as PaperListResponse)
    await mount('/scholars/' + id)
    await vi.waitFor(() => expect(el('.paper-link').textContent).toContain('Visible publication'))
    expect(listPapers).toHaveBeenCalledWith({ scholar_id: id, scope: 'public', limit: 5, sort: 'latest' }, expect.any(AbortSignal))
    expect(document.querySelector('#profile-overview')).toBeNull()
    expect(el('.count').textContent).toBe('1')
    expect(el('.all-papers').getAttribute('href')).toBe('/scholars/' + id + '/papers')
    expect(el('.paper-link').getAttribute('href')).toBe('/papers/abc')
    expect(el('#profile-timeline').style.display).toBe('none')
    el('[aria-controls="profile-timeline"]').click()
    await nextTick()
    expect(el('#profile-papers').style.display).toBe('none')
    el('#profile-timeline summary').click()
    expect(el<HTMLDetailsElement>('#profile-timeline details').open).toBe(true)
    await router.push('/scholars/' + unitId)
    await vi.waitFor(() => expect(el('#profile-papers').textContent).toContain('暂无可查看'))
    expect(document.querySelector('#profile-timeline')).toBeNull()
    expect(document.querySelector('.paper-link')).toBeNull()
  })

  it('distinguishes a paper loading failure from an empty publication list', async () => {
    vi.mocked(listPapers).mockRejectedValueOnce(new Error('offline'))
    await mount('/scholars/' + id)
    await vi.waitFor(() => expect(el('#profile-papers [role=alert]').textContent).toContain('加载失败'))
    expect(document.querySelector('.count')).toBeNull()
    el('#profile-papers .retry').click()
    await vi.waitFor(() => expect(el('#profile-papers').textContent).toContain('暂无可查看'))
    expect(listPapers).toHaveBeenCalledTimes(2)
  })

  it('keeps labels next to the correct unit and blocks two primary appointments', async () => {
    const displayUnits = [
      { id: unitId, name: 'Engineering', role: 'unspecified' as const },
      { id: 'keep:1', name: 'Sciences', role: 'joint' as const },
    ]
    vi.mocked(getScholar).mockResolvedValueOnce({ ...details, affiliations: displayUnits })
    vi.mocked(getBasicProfile).mockResolvedValueOnce({ ...base, displayUnits, unitIds: [unitId],
      unitNames: ['Engineering', 'Sciences'], importedUnits: displayUnits.map(item => ({ ...item, sourceUrl: 'javascript:alert(0)' })) })
    await mount('/scholars/' + id)
    await opened()
    expect(el('.affiliations li:nth-child(2)').textContent).toContain('Sciences兼聘')
    expect(document.querySelector('.source-units a')).toBeNull()
    const change = async (index: number, role: string): Promise<void> => {
      const select = document.querySelectorAll<HTMLSelectElement>('.affiliation-row select')[index]!
      select.value = role
      select.dispatchEvent(new Event('change', { bubbles: true }))
      await nextTick()
    }
    await change(0, 'primary')
    await change(1, 'primary')
    expect(el<HTMLButtonElement>('.primary-action').disabled).toBe(true)
    await change(1, 'joint')
    el('.primary-action').click()
    await vi.waitFor(() => expect(saveBasicProfile).toHaveBeenCalledWith(id, base.version, {
      units: [{ id: unitId, role: 'primary' }, { id: 'keep:1', role: 'joint' }],
    }))
  })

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
