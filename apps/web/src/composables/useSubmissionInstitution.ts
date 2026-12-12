import { getInstitution, type InstitutionLabItem } from '@/api/institutions'
import type { UserProfile } from '@/api/users'
import { useSiteInstitution } from '@/composables/useSiteInstitution'

interface SubmissionInstitution {
  id: string
  loadLabs: () => Promise<InstitutionLabItem[]>
}

type ResolveInstitution = (profile: UserProfile) => Promise<SubmissionInstitution | null>

export const useSubmissionInstitution = (): { resolveInstitution: ResolveInstitution } => {
  const site = useSiteInstitution()
  const resolveInstitution: ResolveInstitution = async (profile) => {
    const slug = site.slug.value
    if (!slug) return null
    const membership = site.match(profile.institution_memberships)
    if (!membership) {
      if (profile.platform_role !== 'platform_admin') return null
      const institution = await getInstitution(slug)
      if (institution.slug !== slug) return null
      return { id: institution.id, loadLabs: async () => institution.labs }
    }

    const loadLabs = async (): Promise<InstitutionLabItem[]> => {
      const allLabs = membership.role === 'owner' || membership.role === 'admin'
      const allowedIds = new Set(profile.lab_memberships
        .filter(lab => lab.institutionId === membership.id)
        .map(lab => lab.id))
      if (!allLabs && !allowedIds.size) return []
      const institution = await getInstitution(slug)
      if (institution.id !== membership.id || institution.slug !== slug) return []
      return allLabs ? institution.labs : institution.labs.filter(lab => allowedIds.has(lab.id))
    }
    return { id: membership.id, loadLabs }
  }
  return { resolveInstitution }
}
