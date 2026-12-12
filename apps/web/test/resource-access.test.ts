// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref, type App } from 'vue'
import i18n from '@/i18n'
import AdminResourceAccess from '@/views/AdminResourceAccess.vue'
import { readAccess, savePolicy, intervene, type AccessReport } from '@/api/resourceAccess'

vi.mock('@/composables/useAuth', () => ({ useAuth: () => ({ token: ref('example') }) }))
vi.mock('@/api/resourceAccess', async importOriginal => ({
  ...await importOriginal<typeof import('@/api/resourceAccess')>(),
  readAccess: vi.fn(), savePolicy: vi.fn(), intervene: vi.fn(),
}))
const summary = { readers: 3, files: 9, downloads: 12, previews: 31, blocked: 4, warnings: 2 }
const report: AccessReport = {
  summary, revision: 4, manage: true, total: 1, trend: [], history: [],
  items: [{ ...summary, id: 'one', label: 'Example User', detail: 'example', action: null,
    last: new Date().toISOString(), signal: 'parallel', until: null, cooldown: null, version: 10 }],
  settings: { downloads10: 20, downloads24: 100, requests1: 30, parallel: 5, unique10: 30, unique24: 150,
    theses24: 60, cooldown: 10, alerts: true, retention: 0 },
}
const el = document.createElement('div')
let app: App
const flush = async (): Promise<void> => {
  await Promise.resolve()
  await nextTick()
  await nextTick()
}
const mount = async (data = report): Promise<void> => {
  vi.mocked(readAccess).mockResolvedValue(data)
  app = createApp(AdminResourceAccess)
  app.use(i18n).component('RouterLink', { template: '<a><slot /></a>' })
  document.body.append(el)
  app.mount(el)
  await flush()
}
const click = async (selector: string): Promise<void> => {
  el.querySelector<HTMLButtonElement>(selector)!.click()
  await flush()
}
const input = async (selector: string, value: string): Promise<void> => {
  const field = el.querySelector<HTMLInputElement>(selector)!
  field.value = value
  field.dispatchEvent(new Event('input'))
  await nextTick()
}
afterEach(() => {
  app.unmount()
  el.remove()
  vi.clearAllMocks()
})
describe('access dashboard', () => {
  it('does not expose protected tabs or account data in summary mode', async () => {
    await mount({ ...report, manage: false, settings: null })
    expect(el.querySelectorAll('.metrics dd')).toHaveLength(6)
    expect(el.textContent).not.toContain('Example User')
    expect(el.querySelector('nav')).toBeNull()
  })
  it('requires a reason and submits the reviewed account revision', async () => {
    await mount()
    await click('[data-view=alerts]')
    await click('.row button')
    expect(el.querySelector<HTMLButtonElement>('.primary')!.disabled).toBe(true)
    await input('textarea', '  Example incident  ')
    await click('.primary')
    expect(intervene).toHaveBeenCalledWith(report.items[0], 'hold', 60, 'Example incident')
  })
  it('rejects invalid retention and daily totals before policy changes', async () => {
    await mount()
    await click('[data-view=policy]')
    await input('textarea', 'Example policy')
    await input('[name=retention]', '6')
    await click('.primary')
    await input('[name=retention]', '30')
    await input('[name=unique24]', '10')
    await click('.primary')
    expect(savePolicy).not.toHaveBeenCalled()
    await input('[name=unique24]', '150')
    await click('.primary')
    expect(savePolicy).toHaveBeenCalledWith({ ...report.settings, retention: 30 }, 4, 'Example policy')
  })
})
