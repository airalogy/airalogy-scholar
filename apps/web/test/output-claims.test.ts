// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import OutputClaimsPanel from '@/components/OutputClaimsPanel.vue'
import i18n from '@/i18n'
import OutputPolicyForm from '@/components/OutputPolicyForm.vue'
import * as governance from '@/api/governance'
import { outputsGet, outputsPost } from '@/api/outputClaims'
vi.mock('@/api/outputClaims', () => ({ outputsGet: vi.fn(), outputsPost: vi.fn() }))
let app: App
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve()
    await nextTick()
  }
}
const row = {
  id: 'example',
  name: 'Example author',
  title: 'Example work',
  byline: 'Example author',
  status: 'offered',
  revision: 3,
  history: [],
  unit: [],
  lab: [],
  personal: 'offered',
  fresh: true,
}
const open = async (enabled: boolean, admin = false): Promise<void> => {
  vi.mocked(outputsGet).mockImplementation(async (_slug, path, params) => {
    if (path === '/delegation') return []
    if (path === '/policy') return { revision: 1, policy: { enabled, campus: false, stages: [] } }
    return {
      enabled,
      items: enabled
        ? [{ ...row, status: 'scope' in params && params.scope === 'queue' ? 'review' : 'offered' }]
        : [],
      next: null,
    }
  })
  const el = document.createElement('div')
  document.body.append(el)
  app = createApp(OutputClaimsPanel, { slug: 'fixture', admin })
  app.component('RouterLink', { template: '<a><slot/></a>' })
  app.use(i18n).mount(el)
  await settle()
}
const button = (label: string): HTMLButtonElement => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === label)
  expect(b).toBeDefined()
  return b!
}
it('shows the same admin-only scopes on desktop and mobile and opens the objection queue', async () => {
  vi.spyOn(governance, 'loadReviewAdmin').mockResolvedValueOnce({
    nodes: [],
    nextOffset: null,
    executionFailures: [],
    grants: [],
    workflows: [],
    tasks: [],
    notifications: [],
  })
  await open(true, true)
  const desktop = Array.from(document.querySelectorAll('.claim-scopes button'), (e) =>
    e.textContent?.trim(),
  )
  const compact = Array.from(document.querySelectorAll('.scope-picker option'), (e) =>
    e.textContent?.trim(),
  )
  expect(desktop).toEqual(['Institution nominations', 'Open objections'])
  expect(compact).toEqual(desktop)
  button('Open objections').click()
  await settle()
  expect(outputsGet).toHaveBeenCalledWith(
    'fixture',
    '',
    { scope: 'corrections', offset: 0 },
    expect.anything(),
  )
})
beforeEach(() => {
  vi.clearAllMocks()
  i18n.global.locale.value = 'en-US'
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})
it('does not expose nomination or decision controls when disabled', async () => {
  await open(false)
  expect(document.body.textContent).toContain('Claims are not enabled')
  expect(document.querySelector('article')).toBeNull()
})
it('shows the selected byline in a preview and only sends a versioned decision on confirmation', async () => {
  await open(true)
  button('Accept my byline').click()
  await settle()
  const dialog = document.querySelector('dialog[open]')!
  expect(dialog.textContent).toContain('Example work')
  expect(outputsPost).not.toHaveBeenCalled()
  const note = dialog.querySelector('input')!
  note.value = 'Checked by author'
  note.dispatchEvent(new Event('input'))
  await settle()
  dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
  expect(outputsPost).toHaveBeenCalledWith(
    'fixture',
    '/decisions',
    { items: [{ id: 'example', revision: 3, action: 'accept', notes: 'Checked by author' }] },
    expect.anything(),
  )
})
it('unit review previews the selected row; cancel leaves the server untouched', async () => {
  await open(true)
  button('Unit verification queue').click()
  await settle()
  const check = document.querySelector<HTMLInputElement>('article input[type=checkbox]')!
  check.click()
  await settle()
  button('Verify selected records (1)').click()
  await settle()
  expect(document.querySelector('dialog[open]')?.textContent).toContain('Example work')
  document.querySelector<HTMLButtonElement>('dialog[open] button[type=button]')!.click()
  await settle()
  expect(outputsPost).not.toHaveBeenCalled()
})
it('keeps the decision and compared names before optional details, and nomination after the inbox', async () => {
  await open(true)
  const article = document.querySelector('article')!
  const detail = article.querySelector('details')!
  expect(detail.open).toBe(false)
  expect(article.querySelectorAll('.byline-pair dd')).toHaveLength(2)
  expect(
    button('Accept my byline').compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  expect(
    article.compareDocumentPosition(document.querySelector('.claim-disclosure')!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})
it('selecting a compact view loads the same scope and decisions as the desktop navigation', async () => {
  await open(true)
  const picker = document.querySelector<HTMLSelectElement>('.scope-picker select')!
  picker.value = 'queue'
  picker.dispatchEvent(new Event('change'))
  await settle()
  expect(outputsGet).toHaveBeenCalledWith(
    'fixture',
    '',
    { scope: 'queue', offset: 0 },
    expect.anything(),
  )
  expect(button('Unit verification queue').getAttribute('aria-pressed')).toBe('true')
  expect(button('Verify')).toBeDefined()
  expect(outputsPost).not.toHaveBeenCalled()
})
it('only saves the edited identity choices when the owner explicitly submits the rule', async () => {
  const policy = {
    enabled: true,
    campus: false,
    site: false,
    stages: [
      {
        label: 'Unit',
        space: 'unit',
        nodeId: 'publication',
        codes: ['undergraduate'],
        waive: false,
      },
    ],
  }
  vi.spyOn(governance, 'loadReviewAdmin').mockResolvedValueOnce({
    nodes: [],
    nextOffset: null,
    executionFailures: [],
    grants: [],
    workflows: [],
    tasks: [],
    notifications: [],
  })
  vi.mocked(outputsGet).mockResolvedValueOnce({ revision: 7, policy })
  vi.mocked(outputsPost).mockResolvedValueOnce({ revision: 8, policy })
  const el = document.createElement('div')
  document.body.append(el)
  app = createApp(OutputPolicyForm, { slug: 'fixture' })
  app.use(i18n).mount(el)
  await settle()
  const initial = el.querySelector<HTMLInputElement>(
    '.identity-options input[value="undergraduate"]',
  )!
  expect(initial.checked).toBe(true)
  initial.click()
  await settle()
  el.querySelector<HTMLInputElement>('.identity-options input[value="doctoral_student"]')!.click()
  const reason = el.querySelector<HTMLInputElement>('.policy-save input')!
  reason.value = 'Verified identities'
  reason.dispatchEvent(new Event('input'))
  await settle()
  expect(outputsPost).not.toHaveBeenCalled()
  el.querySelector('.policy-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
  expect(outputsPost).toHaveBeenCalledWith(
    'fixture',
    '/policy',
    {
      revision: 7,
      notes: 'Verified identities',
      policy: { ...policy, stages: [{ ...policy.stages[0], codes: ['doctoral_student'] }] },
    },
    expect.anything(),
  )
})
it('lets the author decline a mistaken invitation without a note or a suggested replacement', async () => {
  await open(true)
  button('Not my byline').click()
  await settle()
  const dialog = document.querySelector('dialog[open]')!
  expect(dialog.querySelector('input')!.required).toBe(false)
  expect(dialog.querySelector('button.ws-primary')!.hasAttribute('disabled')).toBe(false)
  dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
  expect(outputsPost).toHaveBeenCalledWith(
    'fixture',
    '/decisions',
    { items: [{ id: 'example', revision: 3, action: 'decline', notes: '' }] },
    expect.anything(),
  )
})
it('unit-only attestation offers personal correction and does not imply prior acceptance', async () => {
  await open(true)
  vi.mocked(outputsGet).mockResolvedValueOnce({
    enabled: true,
    next: null,
    items: [{ ...row, status: 'unit_verified', unitVerified: true, personal: 'offered' }],
  })
  button('Refresh').click()
  await settle()
  expect(document.body.textContent).toContain('Unit attested · author has not confirmed')
  button('Request an attribution correction').click()
  await settle()
  expect(document.querySelector('dialog[open] input')?.hasAttribute('required')).toBe(true)
  expect(outputsPost).not.toHaveBeenCalled()
})
