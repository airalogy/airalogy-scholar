import { apiClient } from './client'
import { governanceBase } from './governance'

export type CheckResult = 'readable' | 'auth_failed' | 'unavailable' | 'invalid_data' | 'unchecked'
export interface ConnectorItem {
  key: string
  name: string
  kind: 'directory' | 'theses' | 'other'
  result: CheckResult
  sourceTotal?: number
}
export interface ConnectorRun {
  id: string
  at: string
  status: string
  rows: number
}
export interface ConnectorCoverage {
  kind: 'directory' | 'theses'
  sourceRevision?: string; batchKey: string; observedAt: string; total: number; held: number; omitted: number
  verified: number | null; pending: number | null; runId: string | null
  state: 'unknown' | 'empty' | 'not_started' | 'staging' | 'awaiting' | 'preview_only' | 'failed' | 'partial' | 'complete'
}
export interface Connector {
  coverage?: ConnectorCoverage[]
  sourceRevisions?: Array<{kind:'directory'|'theses';revision:string;observedAt:string}>
  preparationIssue?: { at:string; reason:'source'|'identity'|'size'|'mapping' }
  id: string
  name: string
  credentialStatus: 'active' | 'expired' | 'revoked'
  expectedHours: number
  checkedAt: string | null
  staleAt: string | null
  adapterVersion: string | null
  items: ConnectorItem[]
  policy?: {
    managedHealthChecks?: true
    nextCheckAt?: string
    checkEveryMinutes?: number
    identityRule?: 'verified_identifier' | 'source_scoped'
    conflictRule?: 'hold_for_review'
    absenceRule?: 'retain_on_incremental'
  }
  control?: {canManage:boolean; enabled:boolean; intervalMinutes:number; nextCheckAt:string|null; requestedAt:string|null; dispatchedAt:string|null}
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

export type CheckCommand = {action:'enable'|'disable'|'check'} | {action:'schedule';intervalMinutes:number;nextCheckAt:string}
export const controlChecks = async (slug:string,id:string,command:CheckCommand,signal:AbortSignal):Promise<void> => {
  await apiClient.post(governanceBase(slug)+'/connectors/'+encodeURIComponent(id)+'/control',command,{signal})
}
