// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import RosterPanel from '@/components/RosterPanel.vue'
import i18n from '@/i18n'
import { rosterGet, rosterPost } from '@/api/roster'
vi.mock('@/api/roster', async (original) => ({
  ...(await original<typeof import('@/api/roster')>()),
  rosterGet: vi.fn(),
  rosterPost: vi.fn(),
}))
const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve()
    await nextTick()
  }
}
let app: App
const click = async (label: string, root: ParentNode = document): Promise<void> => {
  const b = [...root.querySelectorAll('button')].find((el) => el.textContent?.trim() === label)
  expect(b).toBeDefined()
  b!.click()
  await settle()
}
beforeEach(async () => {
  vi.clearAllMocks()
  i18n.global.locale.value = 'en-US'
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
  vi.mocked(rosterGet).mockImplementation(async (_slug, path) =>
    path === '/events'
      ? []
      : path === '/settings'
        ? { revision: 3, policy: { keepProfiles: true, audience: 'site', groups: [] } }
        : {
            total: 38,
            items: [
              {
                id: 'record-1',
                name: 'Ada',
                codes: ['postgraduate'],
                units: [],
                works: 1,
                active: true,
                listed: false,
                exception: null,
              },
            ],
          },
  )
  vi.mocked(rosterPost).mockResolvedValue({
    revision: 3,
    matched: 38,
    added: 0,
    removed: 0,
    unchanged: 38,
    token: 'preview-token',
  })
  const el = document.createElement('div')
  document.body.append(el)
  app = createApp(RosterPanel, { slug: 'fixture', canCorrect: false })
  app.use(i18n).mount(el)
  await settle()
})
afterEach(() => {
  app.unmount()
  document.body.replaceChildren()
})
it('separates a page selection from all filter matches and never applies an unconfirmed preview', async () => {
  await click('Select this page')
  await click('Preview impact')
  expect(rosterPost).toHaveBeenLastCalledWith(
    'fixture',
    { kind: 'selection', mode: 'auto', target: { ids: ['record-1'] } },
    expect.anything(),
  )
  await click('Cancel')
  expect(rosterPost).toHaveBeenCalledTimes(1)
  await click('Select all matches')
  await click('Preview impact')
  expect(rosterPost).toHaveBeenLastCalledWith(
    'fixture',
    { kind: 'selection', mode: 'auto', target: { filter: {} } },
    expect.anything(),
  )
  await click('Confirm and apply')
  expect(rosterPost).toHaveBeenLastCalledWith(
    'fixture',
    expect.objectContaining({ kind: 'selection' }),
    expect.anything(),
    'preview-token',
  )
})
it('keeps filters on return from a row, and discards stale selections when filters change', async () => {
  await click('Ada')
  expect(document.querySelector('dialog[open]')?.textContent).toContain('Ada')
  expect(document.querySelector('dialog[open] details')).toBeNull()
  await click('Close')
  await click('Select this page')
  const q = document.querySelector<HTMLInputElement>('input[type=search]')!
  q.value = 'Ada'
  q.dispatchEvent(new Event('input'))
  await settle()
  expect(document.querySelector('.bulk')).toBeNull()
  expect(document.querySelector('tbody')).toBeNull()
  document.querySelector('form.filters')!.dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
  expect(rosterGet).toHaveBeenLastCalledWith(
    'fixture',
    '',
    expect.anything(),
    expect.objectContaining({ q: 'Ada' }),
  )
  await click('Ada')
  await click('Close')
  expect(q.value).toBe('Ada')
})
it('previews institution policy without publishing or changing permissions', async () => {
  await click('Display settings')
  const f = document.querySelector<HTMLFormElement>('.roster-policy')!
  f.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
  f.dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
  expect(rosterPost).toHaveBeenLastCalledWith(
    'fixture',
    {
      kind: 'policy',
      expectedRevision: 3,
      policy: { keepProfiles: false, audience: 'site', groups: [] },
    },
    expect.anything(),
  )
  expect(rosterPost).toHaveBeenCalledTimes(1)
  await click('Cancel')
})
