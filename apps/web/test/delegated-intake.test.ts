// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, type App } from 'vue'
import i18n from '@/i18n'
import Panel from '@/components/DelegatedIntakePanel.vue'

const { get, post, upload, parse } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  upload: vi.fn(),
  parse: vi.fn(),
}))
vi.mock('@/api/client', () => ({ apiClient: { get, post } }))
vi.mock('@/api/files', () => ({ uploadFile: upload }))
vi.mock('@/utils/delegated-package', () => ({ readIntakePackage: parse }))

let app: App
let node: HTMLElement
const pdf = new File(['%PDF-1.7'], 'example.pdf', { type: 'application/pdf' })
const choose = async (): Promise<void> => {
  await vi.waitFor(() => expect(node.querySelector('input')).not.toBeNull())
  const input = node.querySelector('input')!
  Object.defineProperty(input, 'files', { value: [new File([], 'example.zip')] })
  input.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(node.querySelector('li')).not.toBeNull())
}
beforeEach(() => {
  vi.resetAllMocks()
  get.mockResolvedValue({
    data: { data: { institutionId: 'i', units: [{ id: 'u', name: 'Test unit' }] } },
  })
  parse.mockResolvedValue({
    rows: [
      {
        row: 8,
        doi: '10.1234/test',
        title: 'Teaching example',
        identifiers: ['0003'],
        publishYear: 2026,
        paperType: 0,
        language: 1,
        pdfName: 'example.pdf',
      },
    ],
    pdfs: new Map([['example.pdf', pdf]]),
  })
  node = document.createElement('div')
  app = createApp(Panel)
  app.component('RouterLink', { template: '<a><slot /></a>' })
  app.use(i18n)
  app.mount(node)
})
afterEach(() => app.unmount())
it('previews without upload, and retries the same submission without uploading the PDF twice', async () => {
  post
    .mockResolvedValueOnce({ data: { data: { names: ['Author A'] } } })
    .mockRejectedValueOnce(new Error('temporarily unavailable'))
    .mockResolvedValueOnce({ data: {} })
  upload.mockResolvedValue({ id: 'file-id' })
  await choose()
  expect(node.querySelector('select')).toBeNull()
  expect(node.querySelector('.delegate-unit')?.textContent).toContain('Test unit')
  expect(node.textContent).toContain('Author A')
  expect(upload).not.toHaveBeenCalled()
  expect(post.mock.calls.map((c) => c[0])).toEqual(['/v1/papers/delegated/preview'])
  expect(node.querySelector('button')!.disabled).toBe(true)
  for (const el of node.querySelectorAll<HTMLInputElement>('fieldset input:not([type=checkbox]), fieldset textarea')) {
    el.value = el.tagName === 'INPUT' ? 'Example venue' : 'Author A\nAuthor B'
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const confirm = node.querySelector<HTMLInputElement>('fieldset input[type=checkbox]')!
  confirm.checked = true
  confirm.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(node.querySelector('button')!.disabled).toBe(false))
  node.querySelector('button')!.click()
  await vi.waitFor(() =>
    expect(node.querySelector('[role=alert]')?.textContent).toContain('temporarily unavailable'),
  )
  node.querySelector('button')!.click()
  await vi.waitFor(() => expect(node.querySelector('button')!.disabled).toBe(true))
  expect(upload).toHaveBeenCalledTimes(1)
  expect(post.mock.calls.slice(1).map((c) => c[0])).toEqual([
    '/v1/papers/delegated/submit',
    '/v1/papers/delegated/submit',
  ])
  expect(post.mock.calls[2]?.[1]).toEqual(post.mock.calls[1]?.[1])
  expect(post.mock.calls[2]?.[1]).toMatchObject({
    fileId: 'file-id',
    unitId: 'u',
    identifiers: ['0003'],
  })
})
it('does not permit confirmation when any preview fails', async () => {
  post.mockRejectedValueOnce(new Error('Unknown author'))
  await choose()
  expect(node.textContent).toContain('Unknown author')
  expect(node.querySelector('button')!.disabled).toBe(true)
  expect(upload).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledTimes(1)
})
