// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import i18n from '@/i18n'
import Panel from '@/components/InstitutionIntegrationsPanel.vue'
import { connectorHealth, loadConnectors, type Connector } from '@/api/connectors'
vi.mock('@/api/connectors', async (original) => ({
  ...(await original<typeof import('@/api/connectors')>()),
  loadConnectors: vi.fn(),
}))
const card: Connector = {
  id: '1',
  name: 'Campus example',
  credentialStatus: 'active',
  expectedHours: 1,
  checkedAt: '2026-01-01T00:00:00Z',
  staleAt: '2026-01-01T01:00:00Z',
  adapterVersion: '1',
  items: [{ key: 'x', name: 'First feed', kind: 'other', result: 'readable' }],
  directory: null,
  theses: null,
}
it('never confuses report age, partial success, disabled credentials and a new adapter', () => {
  const now = Date.parse(card.checkedAt!)
  expect(connectorHealth(card, now)).toBe('readable')
  expect(connectorHealth(card, now + 3600000)).toBe('stale')
  expect(
    connectorHealth(
      { ...card, items: [...card.items, { ...card.items[0]!, result: 'auth_failed' }] },
      now,
    ),
  ).toBe('partial')
  expect(connectorHealth({ ...card, items: [], checkedAt: null }, now)).toBe('unchecked')
  expect(connectorHealth({ ...card, credentialStatus: 'revoked' }, now)).toBe('inactive')
})
it('renders arbitrary manifests and distinguishes a readable feed from applied imports', async () => {
  vi.mocked(loadConnectors).mockResolvedValue([
    {
      ...card,
      staleAt: '2099-01-01T00:00:00Z',
      items: [{ ...card.items[0]!, kind: 'theses', sourceTotal: 0 }, { ...card.items[0]!, key: 'y', name: 'Second feed' }],
      policy: { checkEveryMinutes: 15, conflictRule: 'hold_for_review' },
      directory: { latest: null, preview: null, applied: null },
      theses: null,
    },
  ])
  const node = document.createElement('div')
  const app = createApp(Panel, { slug: 'fixture' })
  app.use(i18n)
  app.mount(node)
  try {
    await Promise.resolve()
    await nextTick()
    expect(node.textContent).toContain('First feed')
    expect(node.textContent).toMatch(/来源论文记录：0 篇|0 source thesis records/)
    expect(node.textContent).toMatch(/来源总量未提供|Source total not reported/)
    expect(node.textContent).toMatch(/15 分钟|15 minutes/)
    expect(node.textContent).toMatch(/最近人员目录导入（整批）：暂无记录|Latest directory import \(whole batch\).*No record/i)
    expect(node.textContent).toMatch(/暂无可核对的入库记录|no attributable import record/i)
    expect(node.querySelectorAll('button')).toHaveLength(1)
  } finally {
    app.unmount()
  }
})
