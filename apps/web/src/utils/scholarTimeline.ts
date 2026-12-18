import type { ScholarResearchPeriod, TimelineGeneration, TimelineGenerationStatus } from '@/api/scholars'
import type { ScholarTimelineGenerationMode } from '@/api/public-config'

// The generator and the editor keep chronological order; only reading views reverse it.
export const newestPeriodsFirst = (periods: readonly ScholarResearchPeriod[]): ScholarResearchPeriod[] =>
  [...periods].sort((a, b) => b.period_end_year - a.period_end_year || b.period_start_year - a.period_start_year)

export const canShowScholarTimelineGeneration = (
  mode: ScholarTimelineGenerationMode,
  isLoggedIn: boolean,
  canAccessAdmin: boolean,
): boolean => {
  if (!isLoggedIn || mode === 'disabled') {
    return false
  }
  return mode !== 'admin' || canAccessAdmin
}

export const isActiveTimelineGeneration = (
  generation: Pick<TimelineGeneration, 'status'> | null,
): boolean => {
  return generation !== null && ['requested', 'queued', 'running'].includes(generation.status)
}

export const getTimelinePollingDelay = (
  status: TimelineGenerationStatus,
): number | null => {
  if (status === 'requested') {
    return 10_000
  }
  if (status === 'queued' || status === 'running') {
    return 2_000
  }
  return null
}
