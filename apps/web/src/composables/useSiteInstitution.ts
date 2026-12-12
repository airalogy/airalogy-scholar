import { computed, type ComputedRef } from 'vue'
import type { UserProfile } from '@/api/users'
import { usePublicConfig } from '@/composables/usePublicConfig'

interface SiteInstitution {
  slug: ComputedRef<string>
  match: <T extends { slug: string }>(items: readonly T[]) => T | undefined
  canManage: (profile: UserProfile) => boolean
}

// A deployment serves one institution. Array order, defaults and route input
// must never decide which institution receives a write.
export const useSiteInstitution = (): SiteInstitution => {
  const { publicConfig, loadError } = usePublicConfig()
  const slug = computed(() => loadError.value ? '' : publicConfig.value.institution.slug)
  const match = <T extends { slug: string }>(items: readonly T[]): T | undefined => {
    if (!slug.value) return undefined
    const matches = items.filter(item => item.slug === slug.value)
    return matches.length === 1 ? matches[0] : undefined
  }
  const canManage = (profile: UserProfile): boolean => {
    if (!slug.value) return false
    if (profile.platform_role === 'platform_admin') return true
    const role = match(profile.manageable_institutions)?.role
    return role === 'owner' || role === 'admin'
  }
  return { slug, match, canManage }
}
