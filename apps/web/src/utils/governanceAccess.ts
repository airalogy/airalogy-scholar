export type GovernanceAccess = 'manage' | 'monitor' | 'none'

export const governanceAccess = (
  platformAdmin: boolean,
  institutionRole?: string | null,
): GovernanceAccess => {
  if (platformAdmin || institutionRole === 'owner') return 'manage'
  return institutionRole === 'admin' ? 'monitor' : 'none'
}

export const governancePath = (slug: string, monitoring = false): string =>
  '/admin/institutions/' +
  encodeURIComponent(slug) +
  '/governance' +
  (monitoring ? '?tab=integrations' : '')
