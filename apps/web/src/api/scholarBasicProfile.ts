import { apiClient } from './client'
import type { ResearchDirection, ScholarAffiliation, AffiliationRole } from './scholars'

export type ProfileField = 'title' | 'units' | 'research' | 'bio' | 'pinyin'
export interface BasicProfile {
  pinyin?: string
  letter?: string
  version: string
  title: string
  bio: string
  research: ResearchDirection[]
  displayUnits?: Array<ScholarAffiliation & { id: string }>
  importedUnits?: Array<ScholarAffiliation & { sourceUrl?: string }>
  unitNames: string[]
  unitIds: string[]
  manual: ProfileField[]
  officialUnits: string[]
  options: Array<{ id: string; label: string }>
}
export interface ProfileChanges {
  pinyin?: string | null
  title?: string | null
  units?: string[] | Array<{ id: string; role: AffiliationRole }> | null
  research?: ResearchDirection[] | null
  bio?: string | null
}
const path = (id: string): string => `/v1/scholars/${encodeURIComponent(id)}/basic-profile`
export const getBasicProfile = async (id: string, signal?: AbortSignal): Promise<BasicProfile> =>
  (await apiClient.get<{ data: BasicProfile }>(path(id), { signal, promptOnUnauthorized: false })).data.data
export const saveBasicProfile = async (id: string, version: string, changes: ProfileChanges): Promise<BasicProfile> =>
  (await apiClient.patch<{ data: BasicProfile }>(path(id), { version, changes })).data.data
