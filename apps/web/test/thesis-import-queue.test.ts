// @vitest-environment jsdom
import { createApp, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { expect, it, vi } from 'vitest'
import i18n, { setAppLocale } from '@/i18n'
import DefaultReviewWorkflowPanel from '@/components/DefaultReviewWorkflowPanel.vue'
import { apiClient } from '@/api/client'
import AdminPapers from '@/views/AdminPapers.vue'
import AdminTheses from '@/views/AdminTheses.vue'
import ThesisEditor from '@/views/ThesisEditor.vue'

const mocks = vi.hoisted(() => ({ queue: vi.fn(), thesis: vi.fn(), profile: vi.fn(), review: vi.fn(), workflow: vi.fn(), save: vi.fn() }))
vi.mock('@/api/users', () => ({ getMyProfile: mocks.profile }))
vi.mock('@/api/institutions', () => ({
  getReviewWorkflow: mocks.workflow,
  saveReviewWorkflow: mocks.save,
}))
vi.mock('@/api/theses', () => ({
  getDegreeThesis: mocks.thesis, listDegreeThesisReviewQueue: mocks.queue, reviewDegreeThesis: mocks.review,
}))
const fallback = { status: 'simple', workflow: null, effective_name: null, has_unit_workflow: false }
const active = {
  status: 'active', effective_name: '论文复核', has_unit_workflow: false,
  workflow: {
    id: 'default', content_type: 'degree_thesis', name: '论文复核', updated_at: '2026-12-14T01:00:00Z',
    steps: [{ order: 1, name: '复核题录', reviewer_roles: ['owner'] }],
  },
}
const intake = {
  status: 'not_submitted',
  record_state: { source: 'integration', collection: 'collected', review: 'not_submitted', publication: 'unpublished' },
}
const settle = async (): Promise<void> => {
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}
const render = async (manager: boolean, manageable: Array<{ slug: string; role: string }> = [], imported = false): Promise<{ host: HTMLElement; stop: () => void }> => {
  setAppLocale('zh-CN')
  vi.clearAllMocks()
  mocks.workflow.mockResolvedValue(fallback)
  mocks.profile.mockResolvedValue({
    platform_role: manager ? 'platform_admin' : 'member', manageable_institutions: manageable,
    institution_memberships: [{ id: 'one', slug: 'example-university', name: '示例大学', role: 'member', can_review_content: true }],
  })
  mocks.queue.mockImplementation(async ({ queue }: {queue:string}) => queue === 'pending'
    ? { total: 0, items: [] } : { total: 1, items: [{
      ...intake, id: 'draft', record_code: 'DEMO-THS', created_at: '2026-12-10T01:00:00Z',
      can_edit: true, can_review: false, collected_at: '2026-12-10T01:00:00Z',
      current_version: { version_number: 2, title: '示例论文', author_name: '示例作者', training_unit: '示例学院', award_year: 2026 },
      review_history: [{ action: 'draft_imported', actor_name: '示例数据源' }],
    }] })
  const host = document.createElement('div')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: AdminTheses }],
  })
  await router.push(imported ? '/admin/theses?queue=imported' : '/admin/theses')
  const app = createApp(AdminTheses).use(i18n).use(router)
  document.body.append(host)
  app.mount(host)
  await settle()
  return { host, stop: () => { app.unmount(); host.remove() } }
}
const settings = async (): Promise<{ host: HTMLElement; stop: () => void }> => {
  setAppLocale('zh-CN')
  vi.clearAllMocks()
  mocks.workflow.mockResolvedValue(fallback)
  const host = document.createElement('div')
  const contentType = ref<'degree_thesis' | 'paper'>('degree_thesis')
  const app = createApp({
    render: () => h(DefaultReviewWorkflowPanel, {
      slug: 'example-university', settings: true, contentType: contentType.value,
      onSelect: (next: 'degree_thesis' | 'paper'): void => { contentType.value = next },
    }),
  }).use(i18n).component('router-link', { template: '<a><slot /></a>' })
  document.body.append(host)
  app.mount(host)
  await settle()
  return { host, stop: () => { app.unmount(); host.remove() } }
}

it('previews metadata only, full text and internal access without carrying PDF grants to another audience', async () => {
  setAppLocale('zh-CN')
  mocks.thesis.mockResolvedValue({
    ...intake, can_edit: true, institution_id: 'one', review_history: [],
    current_version: { title: '论文', advisors: [], keywords: [], visibility: 'institution', fulltext_visibility: 'restricted', file_id: 'pdf' },
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/theses/:id/edit', component: ThesisEditor }] })
  await router.push('/theses/demo/edit')
  const host = document.createElement('div')
  const app = createApp(ThesisEditor).use(i18n).use(router)
  app.mount(host)
  try {
    await settle()
    expect(host.textContent).toContain('保存修改')
    expect(host.textContent).not.toContain('保存草稿')
    expect(host.querySelector('input[readonly]')).not.toBeNull()
    const audience = host.querySelector<HTMLSelectElement>('select:has(option[value="public"])')!
    const file = host.querySelector<HTMLSelectElement>('select:has(option[value="restricted"]):not(:has(option[value="public"]))')!
    const preview = (): string => host.querySelector('.access-preview')?.textContent ?? ''
    expect(preview()).toContain('不能阅读或下载 PDF')
    file.value = 'institution'
    file.dispatchEvent(new Event('change'))
    await nextTick()
    expect(preview()).toContain('登录后可阅读和下载 PDF')
    audience.value = 'public'
    audience.dispatchEvent(new Event('change'))
    await nextTick()
    expect(file.value).toBe('restricted')
    expect(preview()).toContain('本站读者只能查看')
    audience.value = 'restricted'
    audience.dispatchEvent(new Event('change'))
    await nextTick()
    expect(file.disabled).toBe(true)
    expect(preview()).toContain('普通读者看不到')
  } finally { app.unmount() }
})

it('separates imported records from review decisions and links to the protected editor', async () => {
  const { host, stop } = await render(true)
  try {
    expect(host.querySelector('.institution-bar, .review-panel')).toBeNull()
    expect(mocks.queue.mock.calls[0][0]).not.toHaveProperty('institution_id')
    expect(mocks.workflow).toHaveBeenCalledWith('example-university', 'degree_thesis')
    expect(host.querySelector('.workflow-panel h2')?.textContent).toBe('学位论文审核流程')
    expect(host.querySelector('.workflow-panel :is(select, input, .edit-btn, form)')).toBeNull()
    expect(host.querySelector('.workflow-panel a')?.getAttribute('href')).toBe('/admin/institutions/example-university/governance?tab=review&content=degree_thesis')
    host.querySelectorAll<HTMLButtonElement>('.queue-switch button')[1]!.click()
    await settle()
    expect(mocks.queue.mock.calls[1][0]).not.toHaveProperty('institution_id')
    host.querySelector<HTMLButtonElement>('.queue-item')!.click()
    await nextTick()
    expect(host.querySelector('.import-origin')?.textContent).toContain('示例数据源')
    expect(host.querySelector('.import-origin a')?.getAttribute('href')).toBe('/theses/draft/edit')
    expect(host.querySelector('.review-metadata')?.textContent).not.toContain('v2')
    expect(host.querySelector('.review-abstract')?.textContent).toContain('摘要待补充')
    expect(host.querySelector('.import-origin')?.textContent).toContain('已收录，未发布')
    expect(host.textContent).not.toContain('草稿')
    expect(Array.from(host.querySelectorAll('.record-facts dd'), el => el.textContent)).toEqual([
      '机构接口', '已收录', '未送审', '未发布',
    ])
    expect(host.querySelector('.review-actions')).toBeNull()
    expect(mocks.review).not.toHaveBeenCalled()
    host.querySelector<HTMLButtonElement>('.queue-switch button')!.click()
    await settle()
    expect(host.textContent).not.toContain('示例论文')
  } finally { stop() }
})
it('opens the imported queue directly for managers', async () => {
  const { host, stop } = await render(true, [], true)
  try {
    expect(mocks.queue).toHaveBeenCalledTimes(1)
    expect(mocks.queue.mock.calls[0][0].queue).toBe('imported')
    expect(host.querySelector('.queue-item')?.textContent).toContain('示例论文')
  } finally { stop() }
})
it('keeps imported records out of the ordinary reviewer queue even with a direct link', async () => {
  const { host, stop } = await render(false, [
    { slug: 'another', role: 'owner' },
    { slug: 'example-university', role: 'member' },
  ], true)
  try {
    expect(host.querySelector('.queue-switch, .workflow-panel')).toBeNull()
    expect(mocks.queue.mock.calls[0][0].queue).toBe('pending')
    expect(mocks.workflow).not.toHaveBeenCalled()
  } finally { stop() }
})

it('keeps the ordinary paper queue read-only and links only to paper workflow settings', async () => {
  setAppLocale('zh-CN')
  vi.clearAllMocks()
  mocks.profile.mockResolvedValue({ platform_role: 'platform_admin', manageable_institutions: [] })
  mocks.workflow.mockResolvedValue(fallback)
  const get = vi.spyOn(apiClient, 'get')
    .mockResolvedValueOnce({ status: 200, headers: new Headers(), data: { data: { mode: 'simple', pending: 0 } } })
    .mockResolvedValueOnce({ status: 200, headers: new Headers(), data: { items: [], total: 0, statusTotals: {} } })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: AdminPapers }],
  })
  await router.push('/admin/papers')
  const host = document.createElement('div')
  const app = createApp(AdminPapers).use(i18n).use(router)
  for (const tag of ['a-modal', 'a-input', 'a-pagination', 'a-textarea']) app.component(tag, { render: () => null })
  try {
    app.mount(host)
    await settle()
    expect(mocks.workflow).toHaveBeenCalledExactlyOnceWith('example-university', 'paper')
    expect(host.querySelector('.workflow-panel h2')?.textContent).toBe('普通论文审核流程')
    expect(host.querySelector('.workflow-panel :is(select, input, form, .edit-btn)')).toBeNull()
    expect(host.querySelector('.workflow-panel a')?.getAttribute('href')).toBe('/admin/institutions/example-university/governance?tab=review&content=paper')
  } finally {
    app.unmount()
    get.mockRestore()
  }
})

it('shows the system fallback until a manager configures the site and the server confirms activation', async () => {
  const { host, stop } = await settings()
  try {
    const panel = host.querySelector<HTMLElement>('.workflow-panel')!
    expect(panel.textContent).toContain('系统默认')
    expect(panel.textContent).toContain('单级内容审核')
    expect(panel.querySelector('input, .primary-btn')).toBeNull()
    expect(mocks.save).not.toHaveBeenCalled()
    panel.querySelector<HTMLButtonElement>('.edit-btn')!.click()
    await nextTick()
    expect(panel.textContent).toContain('编辑中')
    expect(panel.textContent).toContain('不能直接收录或发布')
    expect(panel.querySelector<HTMLSelectElement>('.workflow-kind')!.disabled).toBe(true)
    mocks.save.mockResolvedValueOnce(active)
    panel.querySelector<HTMLButtonElement>('.workflow-actions .primary-btn')!.click()
    await settle()
    expect(mocks.save).toHaveBeenCalledWith('example-university', 'degree_thesis', {
      name: '默认审核流程', steps: [{ name: '机构内容审核', reviewer_roles: ['owner', 'admin'] }],
    })
    expect(panel.querySelector('form')).toBeNull()
    expect(panel.textContent).toContain('已生效')
    expect(panel.textContent).toContain('论文复核')
    expect(panel.textContent).toContain('修改流程')
    expect(panel.querySelector('time')?.dateTime).toBe(active.workflow.updated_at)
  } finally { stop() }
})

it('cancels edits without mutating the saved steps, retains failed edits and preserves narrow roles', async () => {
  mocks.workflow.mockResolvedValueOnce(active)
  const { host, stop } = await settings()
  try {
    const panel = host.querySelector<HTMLElement>('.workflow-panel')!
    const click = async (selector: string): Promise<void> => {
      panel.querySelector<HTMLButtonElement>(selector)!.click()
      await settle()
    }
    const setName = async (): Promise<void> => {
      const input = panel.querySelector<HTMLInputElement>('.workflow-name input')!
      input.value = '调整后的流程'
      input.dispatchEvent(new Event('input'))
      await nextTick()
    }
    expect(panel.querySelector('input')).toBeNull()
    expect(panel.textContent).toContain('机构负责人')
    expect(panel.textContent).not.toContain('或管理员')
    await click('.edit-btn')
    expect(panel.querySelector<HTMLButtonElement>('.primary-btn')!.disabled).toBe(true)
    await setName()
    await click('.add-btn')
    await click('.workflow-actions button')
    expect(panel.querySelectorAll('li')).toHaveLength(1)
    expect(panel.textContent).not.toContain('调整后的流程')
    expect(mocks.save).not.toHaveBeenCalled()
    await click('.edit-btn')
    await setName()
    mocks.save.mockRejectedValueOnce(new Error('offline'))
    await click('.primary-btn')
    expect(panel.querySelector('[role="alert"]')?.textContent).toContain('修改已保留')
    expect(panel.querySelector<HTMLInputElement>('.workflow-name input')?.value).toBe('调整后的流程')
    expect(mocks.save.mock.calls[0][2].steps[0].reviewer_roles).toEqual(['owner'])
    mocks.save.mockResolvedValueOnce({ ...active, status: 'governed', effective_name: null })
    await click('.primary-btn')
    expect(panel.textContent).not.toContain('已生效')
    expect(panel.textContent).toContain('不是当前默认流程')
    expect(panel.querySelector('a')).toBeNull()
    expect(panel.querySelector('form, .edit-btn')).toBeNull()
  } finally { stop() }
})

it('does not offer a fake default on load failure or accept a late response for the other material', async () => {
  mocks.workflow.mockRejectedValueOnce(new Error('offline'))
  const { host, stop } = await settings()
  try {
    const panel = host.querySelector<HTMLElement>('.workflow-panel')!
    expect(panel.querySelector('.edit-btn, input')).toBeNull()
    expect(panel.textContent).not.toContain('系统默认')
    let finish!: (value: typeof active) => void
    mocks.workflow.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    panel.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
    const type = panel.querySelector<HTMLSelectElement>('.workflow-kind')!
    type.value = 'paper'
    type.dispatchEvent(new Event('change'))
    await settle()
    expect(mocks.workflow).toHaveBeenLastCalledWith('example-university', 'paper')
    finish(active)
    await settle()
    expect(panel.textContent).toContain('系统默认')
    expect(panel.textContent).not.toContain('论文复核')
  } finally { stop() }
})
