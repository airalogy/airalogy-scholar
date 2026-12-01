import { apiClient } from './client'
import { governanceBase } from './governance'

export type CheckResult = 'readable' | 'auth_failed' | 'unavailable' | 'invalid_data' | 'unchecked'
export interface ConnectorItem {
  key: string
  name: string
  kind: 'directory' | 'theses' | 'other'
  result: CheckResult
}
export interface ConnectorRun {
  id: string
  at: string
  status: string
  rows: number
}
export interface Connector {
  id: string
  name: string
  credentialStatus: 'active' | 'expired' | 'revoked'
  expectedHours: number
  checkedAt: string | null
  staleAt: string | null
  adapterVersion: string | null
  items: ConnectorItem[]
  directory: {
    latest: ConnectorRun | null
    preview: ConnectorRun | null
    applied: ConnectorRun | null
  } | null
  theses: { lastDraftAt: string | null; draftsCreated: number } | null
}
export const connectorHealth = (
  connector: Connector,
  now: number,
): 'inactive' | 'unchecked' | 'stale' | 'partial' | 'failed' | 'readable' => {
  if (connector.credentialStatus !== 'active') return 'inactive'
  if (!connector.checkedAt || !connector.items.length) return 'unchecked'
  if (connector.staleAt && Date.parse(connector.staleAt) <= now) return 'stale'
  if (connector.items.every((i) => i.result === 'unchecked')) return 'unchecked'
  if (connector.items.every((i) => i.result === 'readable')) return 'readable'
  return connector.items.some((i) => i.result === 'readable' || i.result === 'unchecked')
    ? 'partial'
    : 'failed'
}
export const loadConnectors = async (slug: string, signal: AbortSignal): Promise<Connector[]> =>
  (
    await apiClient.get<{ data: { items: Connector[] } }>(governanceBase(slug) + '/connectors', {
      signal,
    })
  ).data.data.items
