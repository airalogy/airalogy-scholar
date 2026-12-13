// @vitest-environment jsdom
import { createApp, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { expect, it, vi } from 'vitest'
import i18n, { setAppLocale } from '@/i18n'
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
  mocks.workflow.mockResolvedValue(null)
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
  app.mount(host)
  await settle()
  return { host, stop: () => app.unmount() }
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

it('saves workflows for the configured site even if another record comes first', async () => {
  const { host, stop } = await render(false, [
    { slug: 'another', role: 'owner' },
    { slug: 'example-university', role: 'admin' },
  ])
  try {
    expect(host.querySelector('.queue-switch')).not.toBeNull()
    host.querySelector<HTMLButtonElement>('.workflow-actions .primary-btn')!.click()
    await settle()
    expect(mocks.save).toHaveBeenCalledWith('example-university', 'degree_thesis', expect.any(Object))
  } finally { stop() }
})
