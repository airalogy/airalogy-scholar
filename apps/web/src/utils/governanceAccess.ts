export type GovernanceAccess = 'manage' | 'monitor' | 'none'

export const governanceAccess = (
  platformAdmin: boolean,
  institutionRole?: string | null,
): GovernanceAccess => {
  if (platformAdmin || institutionRole === 'owner') return 'manage'
  return institutionRole === 'admin' ? 'monitor' : 'none'
}

export const governancePath = (monitoring = false): string =>
  '/admin/governance' + (monitoring ? '?tab=integrations' : '')
