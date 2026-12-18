// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App } from 'vue'
import { createRouter, createWebHistory, RouterView, type Router } from 'vue-router'
import { Button, InputNumber, Modal, Pagination, Select, Message, Popconfirm } from '@arco-design/web-vue'
import i18n from '@/i18n'
import Scholars from '@/views/Scholars.vue'
import ScholarDetail from '@/views/ScholarDetail.vue'
import { getScholar, getScholarDirectory, type ScholarResponse } from '@/api/scholars'
import { addBookmark, listBookmarks } from '@/api/bookmarks'
import { ApiError } from '@/api/client'
import { listPapers, type PaperListResponse } from '@/api/papers'
import { getBasicProfile, saveBasicProfile, type BasicProfile } from '@/api/scholarBasicProfile'

vi.mock('@/api/scholars', () => ({ getScholar: vi.fn(), getScholarDirectory: vi.fn() }))
vi.mock('@/api/scholarBasicProfile', () => ({ getBasicProfile: vi.fn(), saveBasicProfile: vi.fn() }))
vi.mock('@/api/bookmarks', () => ({ listBookmarks: vi.fn(), addBookmark: vi.fn() }))
vi.mock('@/api/authors', () => ({ searchAuthors: async () => ({ items: [], total: 0 }) }))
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
const publication: PaperListResponse['items'][number] = {
  id: 'abc', claimId: null, submissionId: null, title: 'Visible publication', abstract: null,
  doi: null, journal_name: 'Example Journal', publish_year: 2024, publish_date: null, paper_type: 0, language: null,
  authors: [{ id: 'a', name: 'Example Author', order: 1, email: null, scholar_id: id }],
  citation_count: null, pages: null, keywords: [], boundMembers: [], oss_file_id: null,
  preview_url: null, download_url: null, file_url: null, link: null, uploadUserId: 'test', uploadUserName: null,
  institutionId: null, institutionName: null, labId: null, labName: null, reviewStatus: 'approved', reviewNotes: null,
  reviewedAt: null, createdAt: '', updatedAt: '',
}
const pageOf = (items: PaperListResponse['items'], total = items.length): PaperListResponse => ({
  items, total,
  statusTotals: { draft: 0, not_submitted: 0, pending_review: 0, changes_requested: 0, approved: total, archived: 0 },
})
let app: App
let router: Router
let edited: boolean
const mount = async (path: string): Promise<void> => {
  window.history.replaceState(null, '', path)
  router = createRouter({ history: createWebHistory(), routes: [
    { path: '/scholars', component: Scholars },
    { path: '/scholars/:id', name: 'ScholarDetail', component: ScholarDetail },
    { path: '/scholars/:id/papers', name: 'ScholarPapers', component: ScholarDetail },
    { path: '/papers/:id', component: { render: () => h('main', 'Reading') } },
  ] })
  await router.push(path)
  await router.isReady()
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp({ render: () => h(RouterView) })
  app.use(Button).use(Popconfirm).use(InputNumber).use(Pagination).use(Modal).use(Select).use(router).use(i18n).mount(root)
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
  vi.mocked(listBookmarks).mockResolvedValue({ items: [], total: 0 })
  vi.mocked(getBasicProfile).mockResolvedValue(base)
  vi.mocked(listPapers).mockResolvedValue(pageOf([]))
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
        source_papers: [{ paper_id: unitId, title: 'Source', year: 2020, doi: null, has_abstract: true, source_status: 'ok' }],
      }],
    })
    vi.mocked(listPapers).mockResolvedValueOnce(pageOf([publication]))
    await mount('/scholars/' + id)
    await vi.waitFor(() => expect(el('.record-heading a').textContent).toContain('Visible publication'))
    expect(listPapers).toHaveBeenCalledWith(expect.objectContaining({ scholar_id: id, scope: 'public', limit: 10, offset: 0, sort: 'published' }), expect.any(AbortSignal))
    expect(document.querySelector('#profile-overview')).toBeNull()
    expect(el('.count').textContent).toBe('1')
    expect(document.querySelector('.all-papers')).toBeNull()
    expect(el('#profile-papers').textContent).toContain('Example Journal')
    expect(el('#profile-papers').textContent).toContain('Example Author')
    expect(el('.record-heading a').getAttribute('href')).toBe('/papers/abc')
    expect(el('#profile-timeline').style.display).toBe('none')
    el('[aria-controls="profile-timeline"]').click()
    await vi.waitFor(() => expect(el('#profile-papers').style.display).toBe('none'))
    el('#profile-timeline summary').click()
    expect(el<HTMLDetailsElement>('#profile-timeline details').open).toBe(true)
    await router.push('/scholars/' + unitId)
    await vi.waitFor(() => expect(el('#profile-papers').textContent).toContain('暂无可查看'))
    expect(document.querySelector('#profile-timeline')).toBeNull()
    expect(document.querySelector('.record-heading a')).toBeNull()
  })

  it('shows the latest period and publication first without rewriting the saved timeline', async () => {
    const papers = [2021, 2024, 2024, null].map((publish_year, i) => ({
      paper_id: 'ref-' + i, title: 'Study ' + i, year: 2022, publish_year, doi: null,
      has_abstract: false, source_status: 'ok',
    }))
    const periods = [2010, 2020, 2015].map(start => ({
      period_start_year: start, period_end_year: start + 4, focus_summary: 'Summary', focus_tags: [],
      paper_count: 4, papers_with_abstract: 0, papers_without_abstract: 4, source_papers: papers,
    }))
    vi.mocked(getScholar).mockResolvedValue({ ...details, research_timeline: periods })
    await mount('/scholars/' + id + '?tab=timeline')
    await vi.waitFor(() => expect(document.querySelectorAll('.timeline-sources')).toHaveLength(3))
    expect(Array.from(document.querySelectorAll('.timeline-sources'), e => e.getAttribute('data-period')))
      .toEqual(['2020:2024', '2015:2019', '2010:2014'])
    el('.timeline-sources summary').click()
    await vi.waitFor(() => expect(Array.from(document.querySelectorAll('.timeline-sources [data-paper-id]'), e => e.getAttribute('data-paper-id')))
      .toEqual(['ref-1', 'ref-2', 'ref-0', 'ref-3']))
    expect(periods[0].period_start_year).toBe(2010)
    expect(papers[0].publish_year).toBe(2021)
  })

  it('opens related papers by ID, never by title, and restores reading position on return', async () => {
    const source = { title: 'Same title', year: 2022, doi: null, has_abstract: false, source_status: 'ok' }
    vi.mocked(getScholar).mockResolvedValue({
      ...details, research_timeline: [{
        period_start_year: 2020, period_end_year: 2024, focus_summary: 'Original summary', focus_tags: [],
        paper_count: 2, papers_with_abstract: 0, papers_without_abstract: 2,
        source_papers: [
          { ...source, paper_id: unitId, journal_name: 'Example Journal', volume: '21', issue: '4' },
          { ...source, paper_id: null },
        ],
      }],
    })
    await mount('/scholars/' + id + '?tab=timeline')
    await vi.waitFor(() => expect(el('#profile-timeline summary')).toBeTruthy())
    el('#profile-timeline summary').click()
    const main = el('.scholar-detail-page').parentElement!
    main.classList.add('app-main')
    main.scrollTop = 196
    await vi.waitFor(() => expect(document.querySelectorAll('.timeline-sources a[data-paper-id]')).toHaveLength(1))
    expect(el('.timeline-sources .publication-source').textContent).toContain('Example Journal')
    expect(el('.timeline-sources a[data-paper-id]').getAttribute('href')).toBe('/papers/' + unitId)
    el('.timeline-sources a[data-paper-id]').click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/papers/' + unitId))
    main.scrollTop = 0
    router.back()
    await vi.waitFor(() => expect(el<HTMLDetailsElement>('#profile-timeline details').open).toBe(true))
    expect(main.scrollTop).toBe(196)
    expect(document.activeElement).toBe(el('.timeline-sources a[data-paper-id]'))
  })

  it('shares bylines, citations and bookmarks across the full and compact records', async () => {
    const authors = Array.from({ length: 9 }, (_, i) => ({
      id: 'author-' + i, order: i + 1, name: 'Author ' + i, email: null,
      order_verified: true, scholar_id: i === 5 ? id : undefined,
    }))
    const paper = { ...publication, id: unitId, authors, authors_complete: true, doi: '10.1000/test',
      abstract: 'Only in full records', keywords: ['Topic'], pages: '2–12' }
    vi.mocked(listPapers).mockResolvedValue(pageOf([paper]))
    vi.mocked(addBookmark).mockResolvedValue({ bookmarked: true })
    vi.mocked(getScholar).mockResolvedValue({
      ...details, research_timeline: [{
        period_start_year: 2020, period_end_year: 2024, focus_summary: 'Summary', focus_tags: [],
        paper_count: 1, papers_with_abstract: 1, papers_without_abstract: 0,
        source_papers: [{ ...paper, year: 2024, paper_id: unitId, has_abstract: true, source_status: 'ok' }],
      }],
    })
    await mount('/scholars/' + id + '?tab=timeline')
    await vi.waitFor(() => expect(el('#profile-papers .library-record')).toBeTruthy())
    expect(document.querySelector('.timeline-sources .library-record')).toBeNull()
    el('.timeline-sources summary').click()
    await vi.waitFor(() => expect(document.querySelectorAll('.library-record')).toHaveLength(2))
    const full = el('#profile-papers .library-record')
    const compact = el('.timeline-sources .library-record')
    for (const selector of ['.record-heading a', '.publication-facts']) {
      expect(compact.querySelector(selector)?.textContent).toEqual(full.querySelector(selector)?.textContent)
    }
    expect(full.querySelector('.record-abstract')?.textContent).toBe(paper.abstract)
    expect(compact.querySelector('.record-abstract, .record-foot')).toBeNull()
    expect(el('.timeline-sources .current').getAttribute('href')).toBe('/scholars/' + id)
    expect(el('.timeline-sources .publication-tools').textContent).toContain('10.1000/test')
    el('.timeline-sources .publication-authors button').click()
    await nextTick()
    expect(el('.timeline-sources .publication-authors').textContent).toContain('Author 4')
    el('.timeline-sources .paper-bookmark').click()
    await vi.waitFor(() => expect(document.querySelectorAll('.paper-bookmark[aria-pressed=true]')).toHaveLength(2))
    expect(addBookmark).toHaveBeenCalledWith(unitId)
    expect(listBookmarks).toHaveBeenCalledTimes(1)
    expect(listBookmarks).toHaveBeenCalledWith(50, 0, false, [unitId], expect.any(AbortSignal))
    expect(router.currentRoute.value.query.tab).toBe('timeline')
  })

  it('batches bookmark checks for an expanded period and displays an older saved paper', async () => {
    const papers = Array.from({ length: 51 }, (_, i) => ({
      paper_id: 'paper-' + i, title: 'Study ' + i, year: 2022, doi: null, has_abstract: false, source_status: 'ok',
    }))
    vi.mocked(listBookmarks).mockResolvedValueOnce({ items: [], total: 0 }).mockResolvedValueOnce({
      items: [{ id: 'saved', paperId: 'paper-50', createdAt: '2020-01-01' }], total: 1,
    })
    vi.mocked(getScholar).mockResolvedValue({ ...details, research_timeline: [{
      period_start_year: 2020, period_end_year: 2024, focus_summary: 'Summary', focus_tags: [],
      paper_count: 51, papers_with_abstract: 0, papers_without_abstract: 51, source_papers: papers,
    }] })
    await mount('/scholars/' + id + '?tab=timeline')
    await vi.waitFor(() => expect(el('.timeline-sources summary')).toBeTruthy())
    expect(listBookmarks).not.toHaveBeenCalled()
    el('.timeline-sources summary').click()
    await vi.waitFor(() => expect(el('.timeline-sources article:last-child .paper-bookmark').getAttribute('aria-pressed')).toBe('true'))
    expect(vi.mocked(listBookmarks).mock.calls.map(args => args[3]?.length)).toEqual([50, 1])
  })

  it('pages through every linked publication in the profile and returns from a paper at the same page', async () => {
    vi.mocked(getScholar).mockResolvedValue({ ...details, bio: 'Biography' })
    const works = Array.from({ length: 21 }, (_, i) => ({
      ...publication, id: 'p' + i, title: 'Result ' + (i + 1), publish_year: 2025 - i,
    }))
    vi.mocked(listPapers).mockImplementation(async ({ offset = 0, limit = 10 } = {}) =>
      pageOf(works.slice(offset, offset + limit), works.length))
    await mount('/scholars/' + id)
    await vi.waitFor(() => expect(el('.count').textContent).toBe('21'))
    el('[aria-controls="profile-papers"]').click()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('ScholarPapers'))
    expect(el('#profile-papers').style.display).not.toBe('none')
    expect(document.querySelectorAll('.record-heading')).toHaveLength(10)
    for (const page of [2, 3]) {
      const link = Array.from(document.querySelectorAll<HTMLElement>('.arco-pagination-item'))
        .find(item => item.textContent?.trim() === String(page))
      expect(link).toBeDefined()
      link!.click()
      const offset = (page - 1) * 10
      await vi.waitFor(() => expect(el('.record-heading a').textContent).toBe('Result ' + (offset + 1)))
      expect(listPapers).toHaveBeenLastCalledWith(expect.objectContaining({
        scholar_id: id, scope: 'public', sort: 'published', offset, limit: 10,
      }), expect.any(AbortSignal))
    }
    expect(document.querySelectorAll('.record-heading')).toHaveLength(1)
    expect(listPapers).toHaveBeenCalledTimes(3)
    expect(getScholar).toHaveBeenCalledTimes(1)
    el('.record-heading a').click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/papers/p20'))
    router.back()
    await vi.waitFor(() => expect(el('.record-heading a').textContent).toBe('Result 21'))
    expect(el('#profile-papers').style.display).not.toBe('none')
    expect(router.currentRoute.value.query.page).toBe('3')
  })

  it('preserves the full scholar count on a filtered link and resets within that scholar', async () => {
    vi.mocked(getScholar).mockResolvedValue({ ...details, bio: 'Biography' })
    vi.mocked(listPapers).mockImplementation(async params => params?.q ? pageOf([]) : pageOf([publication], 21))
    await mount('/scholars/' + id + '/papers?q=missing&type=6&sort=citations')
    await vi.waitFor(() => expect(el('.count').textContent).toBe('21'))
    expect(el('#profile-papers').style.display).not.toBe('none')
    expect(el('.results-toolbar [role=status]').textContent).toContain('0')
    expect(listPapers).toHaveBeenCalledWith(expect.objectContaining({
      q: 'missing', paper_type: 6, sort: 'citations', scholar_id: id, scope: 'public',
    }), expect.any(AbortSignal))
    el('.reset-btn').click()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({}))
    expect(listPapers).toHaveBeenLastCalledWith(expect.objectContaining({
      scholar_id: id, scope: 'public', sort: 'published', offset: 0, q: undefined, paper_type: undefined,
    }), expect.any(AbortSignal))
  })

  it('recovers a stale publications page without dropping the scholar or sort', async () => {
    vi.mocked(listPapers).mockResolvedValueOnce(pageOf([], 1)).mockResolvedValueOnce(pageOf([publication]))
    await mount('/scholars/' + id + '/papers?sort=latest&page=9')
    await vi.waitFor(() => expect(el('.record-heading a').textContent).toBe(publication.title))
    expect(router.currentRoute.value.query).toEqual({ sort: 'latest' })
    expect(listPapers).toHaveBeenCalledTimes(2)
    expect(listPapers).toHaveBeenLastCalledWith(expect.objectContaining({
      offset: 0, scholar_id: id, scope: 'public', sort: 'latest',
    }), expect.any(AbortSignal))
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
  it('edits a Chinese reading in the existing profile form without submitting other fields', async () => {
    vi.mocked(getScholar).mockResolvedValue({ ...details, name: '单明' })
    vi.mocked(getBasicProfile).mockResolvedValue({ ...base, pinyin: 'shan ming', letter: 'S' })
    await mount('/scholars/' + id)
    await opened()
    const field = el<HTMLInputElement>('#basic-pinyin')
    expect(field.value).toBe('shan ming')
    field.value = 'danming'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(el<HTMLButtonElement>('.primary-action').disabled).toBe(true)
    field.value = 'dan ming'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    el('.primary-action').click()
    await vi.waitFor(() => expect(saveBasicProfile).toHaveBeenCalledWith(id, base.version, { pinyin: 'dan ming' }))
  })
  it('restores automatic spelling without clearing other edits', async () => {
    vi.mocked(getScholar).mockResolvedValue({ ...details, name: '单明' })
    vi.mocked(getBasicProfile).mockResolvedValue({ ...base, pinyin: 'dan ming', letter: 'D', manual: ['pinyin', 'title'] })
    await mount('/scholars/' + id)
    await opened()
    el('.reading .follow-source input').click()
    await nextTick()
    el('.primary-action').click()
    await vi.waitFor(() => expect(saveBasicProfile).toHaveBeenCalledWith(id, base.version, { pinyin: null }))
  })
  it('keeps a direct visitor on the detail page and does not overwrite newer edits', async () => {
    await mount('/scholars/' + id)
    await opened()
    expect(document.querySelector('#basic-pinyin')).toBeNull()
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
