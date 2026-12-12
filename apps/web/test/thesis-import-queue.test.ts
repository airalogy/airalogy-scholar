// @vitest-environment jsdom
import { createApp, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import i18n, { setAppLocale } from '@/i18n'
import AdminTheses from '@/views/AdminTheses.vue'

const mocks = vi.hoisted(() => ({ queue: vi.fn(), profile: vi.fn(), review: vi.fn() }))
vi.mock('@/api/users', () => ({ getMyProfile: mocks.profile }))
vi.mock('@/api/institutions', () => ({
  getReviewWorkflow: async () => null,
  listInstitutions: async () => [{ id: 'one', slug: 'sample', name: '示例大学' }],
  saveReviewWorkflow: vi.fn(),
}))
vi.mock('@/api/theses', () => ({
  listDegreeThesisReviewQueue: mocks.queue, reviewDegreeThesis: mocks.review,
}))
const settle = async (): Promise<void> => {
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}
const render = async (manager: boolean): Promise<{ host: HTMLElement; stop: () => void }> => {
  setAppLocale('zh-CN')
  mocks.profile.mockResolvedValue({
    platform_role: manager ? 'platform_admin' : 'member', manageable_institutions: [],
    institution_memberships: [{ id: 'one', slug: 'sample', name: '示例大学', role: 'member', can_review_content: true }],
  })
  mocks.queue.mockImplementation(async ({ queue }: {queue:string}) => queue === 'pending'
    ? { total: 0, items: [] } : { total: 1, items: [{
      id: 'draft', record_code: 'DEMO-THS', created_at: '2026-12-10T01:00:00Z',
      can_edit: true, can_review: false,
      current_version: { title: '示例论文', author_name: '示例作者', training_unit: '示例学院', award_year: 2026 },
      review_history: [{ action: 'draft_imported', actor_name: '示例数据源' }],
    }] })
  const host = document.createElement('div')
  const app = createApp(AdminTheses).use(i18n)
  app.component('RouterLink', { props: ['to'], template: '<a :href="to"><slot /></a>' })
  app.mount(host)
  await settle()
  return { host, stop: () => app.unmount() }
}
it('separates imported drafts from review decisions and links to the protected editor', async () => {
  const { host, stop } = await render(true)
  try {
    host.querySelectorAll<HTMLButtonElement>('.queue-switch button')[1]!.click()
    await settle()
    host.querySelector<HTMLButtonElement>('.queue-item')!.click()
    await nextTick()
    expect(host.querySelector('.import-origin')?.textContent).toContain('示例数据源')
    expect(host.querySelector('.import-origin a')?.getAttribute('href')).toBe('/theses/draft/edit')
    expect(host.querySelector('.review-actions')).toBeNull()
    expect(mocks.review).not.toHaveBeenCalled()
    host.querySelector<HTMLButtonElement>('.queue-switch button')!.click()
    await settle()
    expect(host.textContent).not.toContain('示例论文')
  } finally { stop() }
})
it('keeps drafts out of the ordinary reviewer queue', async () => {
  const { host, stop } = await render(false)
  try { expect(host.querySelector('.queue-switch')).toBeNull() } finally { stop() }
})
