import { apiClient } from './client'
import { governanceBase } from './governance'
export interface OutputStage {
  label: string
  space: 'lab' | 'unit'
  nodeId: string
  codes: string[]
  waive: boolean
}
export interface Delegate {
  personId: string
  nodeId: string
  verify: boolean
  personName?: string
  nodeName?: string
  appointmentId?: string
}
export interface DelegateUnit {
  id: string
  name: string
  verify: boolean
}
export interface OutputPolicy {
  delegates?: Delegate[]
  enabled: boolean
  site?: boolean
  campus: boolean
  stages: OutputStage[]
}
export interface OutputSettings {
  revision: number
  policy: OutputPolicy
}
export interface OutputItem {
  id: string
  changeCaseId: string | null
  correction?: string | null
  canResolve?: boolean
  unitVerified?: boolean
  correctionCaseStatus?: string | null
  canReopen: boolean
  revision: number
  title: string
  doi: string | null
  name: string
  byline: string
  status: string
  source: string
  hidden: boolean
  fresh: boolean
  waiting: string | null
  policyRevision: number
  siteEligible: boolean
  cleared: boolean
  site: boolean
  personal: string
  lab: { label: string; state: string }[]
  unit: { label: string; state: string }[]
  campus: boolean
  publicRecord: boolean
  restricted: boolean
  history: { action: string; stage?: string; at: string; notes?: string }[]
}
export interface OutputPage {
  items: OutputItem[]
  next: number | null
  enabled: boolean
}
export interface Material {
  claimId: string
  title: string
  doi: string | null
  authors: { id: string; name: string }[]
}
const base = (slug: string): string => governanceBase(slug) + '/output-claims'
export const outputsGet = async <T>(
  slug: string,
  path: string,
  params: object,
  signal: AbortSignal,
): Promise<T> => (await apiClient.get<{ data: T }>(base(slug) + path, { params, signal })).data.data
export const outputsPost = async <T>(
  slug: string,
  path: string,
  body: object,
  signal: AbortSignal,
): Promise<T> => (await apiClient.post<{ data: T }>(base(slug) + path, body, { signal })).data.data
