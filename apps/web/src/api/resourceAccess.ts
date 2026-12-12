import { apiClient } from './client'

export type ReportView = 'overview' | 'accounts' | 'resources' | 'alerts' | 'history'
export type Intervention = 'hold' | 'reset' | 'boost'
export const fields = ['downloads10', 'downloads24', 'unique10', 'unique24', 'theses24', 'requests1', 'parallel', 'cooldown', 'retention'] as const
export type Limits = Record<typeof fields[number], number> & { alerts: boolean }
interface Metrics {
  previews: number
  downloads: number
  readers: number
  files: number
  warnings: number
  blocked: number
}
export interface AccessRow extends Metrics {
  id: string
  label: string
  detail: string
  signal: string | null
  last: string
  cooldown: string | null
  action: Intervention | null
  until: string | null
  version: number
}
export interface AccessReport {
  manage: boolean
  summary: Metrics
  trend: { date: string; previews: number; downloads: number; blocked: number }[]
  history: { id: number; actor: string; target: string | null; action: string; reason: string; at: string; until: string | null }[]
  items: AccessRow[]
  total: number
  revision: number
  settings: Limits | null
}
const base = '/v1/institutions/resource-access'
export const readAccess = async (
  params: { days: number; view: ReportView; kind: string; offset: number; q?: string }, signal: AbortSignal,
): Promise<AccessReport> => {
  const result = await apiClient.get<{ data: AccessReport }>(base, { params, signal })
  return result.data.data
}
export const savePolicy = async (settings: Limits, revision: number, reason: string): Promise<void> => {
  await apiClient.put(base + '/policy', { settings, revision, reason })
}
export const intervene = async (item: AccessRow, action: Intervention, minutes: number, reason: string): Promise<void> => {
  await apiClient.post(base + '/accounts/' + item.id, { revision: item.version, action, minutes, reason })
}
