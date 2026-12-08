import { apiClient } from './client'
import { governanceBase } from './governance'
import { identityCodes } from './personnel-governance'
export const codes = [...identityCodes, 'unknown'] as const
export interface RosterGroup {
  key: string
  zh: string
  en: string
  codes: string[]
  mode: 'manual' | 'works' | 'all'
}
export interface RosterPolicy {
  keepProfiles: boolean
  audience: 'site' | 'authenticated'
  groups: RosterGroup[]
}
export interface RosterFilters {
  q?: string
  code?: string
  unit?: string
  unassigned?: boolean
  queued?: boolean
  listed?: boolean
  hasWorks?: boolean
}
export interface RosterRow {
  id: string
  name: string
  codes: string[]
  units: string[]
  works: number
  queued: boolean
  linked: boolean
  active: boolean
  lifecycle: string
  listed: boolean
  exception: 'include' | 'exclude' | null
}
export interface RosterSettings {
  revision: number
  policy: RosterPolicy
}
export interface RosterEvent {
  revision: number
  kind: string
  added: number
  removed: number
  at: string
}
export type RosterChange =
  | { kind: 'policy'; policy: RosterPolicy; expectedRevision: number }
  | {
      kind: 'selection'
      mode: 'include' | 'exclude' | 'auto' | 'queue' | 'unqueue'
      target: { ids: string[] } | { filter: RosterFilters }
    }
export interface RosterImpact {
  matched: number
  added: number
  removed: number
  unchanged: number
  revision: number
  token: string
}
const base = (slug: string): string => governanceBase(slug) + '/roster'
export const rosterGet = async <T>(
  slug: string,
  path: string,
  signal: AbortSignal,
  params?: object,
): Promise<T> =>
  (await apiClient.get<{ code: 0; data: T }>(base(slug) + path, { signal, params })).data.data
export const rosterPost = async (
  slug: string,
  change: RosterChange,
  signal: AbortSignal,
  token?: string,
): Promise<RosterImpact> =>
  (
    await apiClient.post<{ code: 0; data: RosterImpact }>(
      base(slug) + (token ? '/apply' : '/preview'),
      token ? { change, token } : change,
      { signal },
    )
  ).data.data
