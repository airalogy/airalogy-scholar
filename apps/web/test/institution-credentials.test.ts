// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { Button, Checkbox, Input, InputNumber, Modal, Popconfirm, Select } from '@arco-design/web-vue'
import i18n, { setAppLocale } from '@/i18n'
import Panel from '@/components/InstitutionCredentialsPanel.vue'
import { loadDirectory, type DirectorySource } from '@/api/governance'
import {
  createInstitutionApiCredential, listInstitutionApiCredentials, rotateInstitutionApiCredential,
  revokeInstitutionApiCredential, type InstitutionApiCredential, type InstitutionDetailResponse,
} from '@/api/institutions'

vi.mock('@/api/institutions', () => ({
  createInstitutionApiCredential: vi.fn(), listInstitutionApiCredentials: vi.fn(),
  rotateInstitutionApiCredential: vi.fn(), revokeInstitutionApiCredential: vi.fn(),
}))
vi.mock('@/api/governance', () => ({ loadDirectory: vi.fn() }))
const institution: InstitutionDetailResponse = {
  id: 'school', slug: 'demo', name: '示例大学', website: null, summary: null, labs: [], memberCount: 0, labCount: 0,
  access: { platform_role: 'member', institution_role: 'owner', can_edit_content: true, can_review_content: true, can_import_data: true, can_manage_members: true },
}
const cred: InstitutionApiCredential = {
  id: 'id', clientId: 'fixture-public', name: 'Directory', status: 'active', scopes: ['directory:sync'],
  revokedAt: null, lastUsedAt: null, lastUsedIp: null, createdAt: '2026-01-01', updatedAt: '2026-01-01', expiresAt: '2027-01-01',
}
const directorySource = (id: string, enabled: boolean): DirectorySource => ({
  id, key: id, name: id, enabled, authoritative: false, deactivateMissing: false,
  maxDeactivationPercent: 5, expectedIntervalHours: 24, lastSequence: 0, lastAppliedAt: null, overdue: false,
})
let app: App
let host: HTMLDivElement
const settle = async (): Promise<void> => { await Promise.resolve(); await nextTick(); await nextTick() }
const mount = async (): Promise<void> => {
  host = document.createElement('div')
  document.body.append(host)
  app = createApp(Panel, { institution }).use(i18n)
  for (const component of [Button, Checkbox, Input, InputNumber, Modal, Popconfirm, Select]) app.use(component)
  app.mount(host)
  await settle()
}
const pick = async (value: string): Promise<void> => {
  host.querySelector<HTMLInputElement>('input[value="' + value + '"]')!.click()
  await settle()
}
const enter = async (selector: string, value: string): Promise<void> => {
  const field = document.querySelector<HTMLInputElement>(selector)!
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.dispatchEvent(new Event('change', { bubbles: true }))
  field.dispatchEvent(new Event('blur'))
  await settle()
}
const submit = (): HTMLButtonElement => host.querySelector('button[type="submit"]')!
beforeEach(() => {
  vi.resetAllMocks()
  setAppLocale('zh-CN')
  vi.mocked(listInstitutionApiCredentials).mockResolvedValue([])
  vi.mocked(createInstitutionApiCredential).mockResolvedValue({ credential: { ...cred, scopes: ['integrations:report'] }, clientSecret: 'fixture-only-secret' })
  vi.stubGlobal('ResizeObserver', class { observe (): void {} disconnect (): void {} unobserve (): void {} })
})
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})
it('starts with status-only access, explains freshness, and keeps its secret masked until requested', async () => {
  await mount()
  expect(host.querySelector<HTMLInputElement>('input[value="report"]')?.checked).toBe(true)
  expect(host.querySelector<HTMLInputElement>('input[id$="-name"]')!.placeholder).toContain('示例大学数据中台')
  expect(host.textContent).toContain('不会改变检测频率')
  expect(host.querySelector('details')?.open).toBe(false)
  expect(loadDirectory).not.toHaveBeenCalled()
  expect(submit().disabled).toBe(true)
  await enter('input[id$="-name"]', ' Monitor ')
  submit().click()
  await settle()
  expect(createInstitutionApiCredential).toHaveBeenCalledWith('demo', { name: 'Monitor', expiresInDays: 90, scopes: ['integrations:report'], reporting: { expectedHours: 24 } })
  expect(host.textContent).not.toContain('fixture-only-secret')
  expect(document.activeElement).toBe(host.querySelector('.secret-panel'))
  host.querySelector<HTMLButtonElement>('[aria-pressed="false"]')!.click()
  await settle()
  expect(host.textContent).toContain('fixture-only-secret')
  host.querySelector<HTMLButtonElement>('.secret-panel > button')!.click()
  await settle()
  expect(host.textContent).not.toContain('fixture-only-secret')
  expect(host.querySelector('.status-active')).not.toBeNull()
  const next = host.querySelector('aside')!
  expect(document.activeElement).toBe(next)
  expect(next.querySelector('a')?.getAttribute('href')).toContain('?tab=integrations')
  next.querySelector('button')!.click()
  await settle()
  expect(host.querySelector('aside')).toBeNull()
  expect(document.activeElement).toBe(host.querySelector('input[id$="-name"]'))
})
it('switches to directory with only enabled sources and submits only its bound permission', async () => {
  vi.mocked(loadDirectory).mockResolvedValue({
    writer: { sourceId: null, credentialId: null, revision: 0 }, credentials: [],
    sources: [directorySource('disabled', false), directorySource('faculty', true)], runs: [],
    policy: { admissionMode: 'sso', requireAppointment: false },
  })
  await mount()
  await pick('directory')
  expect(host.querySelector('input[id$="-hours"]')).toBeNull()
  expect(host.querySelector<HTMLInputElement>('input[id$="-name"]')!.placeholder).toContain('人事系统')
  await enter('input[id$="-name"]', 'HR')
  submit().click()
  await settle()
  expect(createInstitutionApiCredential).toHaveBeenCalledWith('demo', { name: 'HR', expiresInDays: 90, scopes: ['directory:sync'], directorySourceId: 'faculty' })
})
it('separates a failed or empty source list from content permissions and never sends report fields for imports', async () => {
  vi.mocked(loadDirectory).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ writer: { sourceId: null, credentialId: null, revision: 0 }, credentials: [], sources: [], runs: [], policy: { admissionMode: 'sso', requireAppointment: false } })
  await mount()
  await pick('directory')
  expect(host.querySelector('[role="alert"]')).not.toBeNull()
  host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
  await settle()
  expect(host.textContent).toContain('尚无可用的同步来源')
  await enter('input[id$="-name"]', 'Library')
  expect(submit().disabled).toBe(true)
  await pick('imports')
  const boxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
  expect(boxes).toHaveLength(3)
  for (const box of boxes) {
    box.click()
    await settle()
  }
  await settle()
  expect(submit().disabled).toBe(true)
  boxes[0]!.click()
  await settle()
  submit().click()
  await settle()
  expect(createInstitutionApiCredential).toHaveBeenCalledWith('demo', { name: 'Library', expiresInDays: 90, scopes: ['papers:import'] })
})
it('recovers from a list error without showing a false empty state and respects the active limit', async () => {
  vi.mocked(listInstitutionApiCredentials).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(
    Array.from({ length: 10 }, (_, i) => ({ ...cred, id: String(i) })),
  )
  await mount()
  expect(host.querySelector('.empty')).toBeNull()
  expect(host.querySelector('form')).toBeNull()
  host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
  await settle()
  expect(host.querySelectorAll('.credential-card')).toHaveLength(10)
  await enter('input[id$="-name"]', 'Test')
  expect(submit().disabled).toBe(true)
})
it('shows translated purpose descriptions and generic institution-specific examples in English', async () => {
  setAppLocale('en-US')
  await mount()
  expect(host.textContent).toContain('Cannot import people or papers')
  expect(host.querySelector<HTMLInputElement>('input[id$="-name"]')!.placeholder).toContain('示例大学 data platform')
  expect(host.textContent).not.toContain('adminInstitutionContent.')
})
it('keeps the draft after a failed create and never offers actions on a revoked credential', async () => {
  vi.mocked(listInstitutionApiCredentials).mockResolvedValue([{ ...cred, status: 'revoked' }])
  vi.mocked(createInstitutionApiCredential).mockRejectedValueOnce(new Error('offline'))
  await mount()
  expect(host.querySelector('.credential-card .inline-actions')).toBeNull()
  expect(host.querySelector('.quota')?.textContent).toContain('0 / 10')
  await enter('input[id$="-name"]', 'Monitor')
  submit().click()
  await settle()
  expect(host.querySelector('.secret-panel')).toBeNull()
  expect(host.querySelector<HTMLInputElement>('input[id$="-name"]')?.value).toBe('Monitor')
  expect(submit().disabled).toBe(false)
})
it('rotates with the explicitly confirmed lifetime independent of the creation form', async () => {
  vi.mocked(listInstitutionApiCredentials).mockResolvedValue([cred])
  vi.mocked(rotateInstitutionApiCredential).mockResolvedValue({ credential: cred, clientSecret: 'fixture-rotation' })
  await mount()
  await enter('input[id$="-days"]', '7')
  host.querySelector<HTMLButtonElement>('.credential-card .inline-actions button')!.click()
  await settle()
  expect(document.querySelector<HTMLInputElement>('input[id$="-rotation"]')?.value).toBe('90')
  expect(rotateInstitutionApiCredential).not.toHaveBeenCalled()
  await enter('input[id$="-rotation"]', '30')
  document.querySelector<HTMLButtonElement>('.arco-modal-footer .arco-btn-primary')!.click()
  await settle()
  expect(rotateInstitutionApiCredential).toHaveBeenCalledWith('demo', cred.id, 30)
  expect(revokeInstitutionApiCredential).not.toHaveBeenCalled()
})
