import type { FastifyInstance } from 'fastify'
import type { Prisma, institution_intake_policies } from '../../prisma/generated/client'
import { lockMutationScope } from '../utils/advisory-lock'
import { reviewMode } from './configuration'

export type IntakeKind = 'paper' | 'degree_thesis'

export const getIntakePolicy = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  credentialId: string,
  kind: IntakeKind,
): Promise<institution_intake_policies | null> => {
  await lockMutationScope(tx, 'institution-identity', institutionId)
  await lockMutationScope(tx, 'intake-policy', credentialId)
  return tx.institution_intake_policies.findFirst({
    where: { institutionId, credentialId, kind },
    orderBy: { revision: 'desc' },
  })
}

export const requiresReview = async (
  app: FastifyInstance,
  tx: Prisma.TransactionClient,
  institutionId: string,
  kind: IntakeKind,
): Promise<boolean> => {
  await lockMutationScope(tx, 'institution-identity', institutionId)
  await lockMutationScope(tx, 'institution', institutionId)
  return (
    app.deployment.managementMode !== 'self_hosted' ||
    (await reviewMode(tx, institutionId, kind)) !== 'simple'
  )
}

export interface ReleaseGrant {
  metadata: 'public' | 'institution' | 'restricted'
  fulltext: 'public' | 'institution' | 'restricted'
  reference: string
  embargoUntil?: string
}

export const intakeIssue = (
  policy: Pick<institution_intake_policies, 'mode' | 'kind' | 'metadata' | 'fulltext'>,
  required: boolean,
  grant?: ReleaseGrant,
  hasFile = false,
): string | null => {
  if (policy.mode === 'draft' || policy.mode === 'review') return null
  if (required) return 'review_required'
  if (policy.mode === 'collect' || policy.kind === 'paper') return null
  if (!grant?.reference.trim() || grant.metadata !== policy.metadata) return 'metadata_grant'
  if (policy.fulltext !== 'restricted') {
    if (!hasFile) return 'missing_file'
    if (grant.fulltext !== policy.fulltext) return 'file_grant'
  }
  return null
}

export const fileReleased = (
  version: {
    visibility: string
    fulltext_visibility?: string | null
    fulltext_embargo_until?: Date | null
  },
  now = new Date(),
): boolean =>
  (version.visibility === 'public' || version.visibility === 'institution') &&
  (version.fulltext_visibility ?? version.visibility) === version.visibility &&
  (!version.fulltext_embargo_until || version.fulltext_embargo_until <= now)
