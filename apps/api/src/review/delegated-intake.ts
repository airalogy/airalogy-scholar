import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../prisma/generated/client'
import { activeAppointmentWhere } from '../directory/policy'
import { normalizeInstitutionInternalId } from '../utils/institution-identifiers'
import { eligibleGrantPeople } from './authorization'
import { hasGovernedReview } from './configuration'

export interface Delegation {
  unitId: string
  identifiers: string[]
}

export const isDelegatedSnapshot = (snapshot: unknown): boolean =>
  typeof snapshot === 'object' && snapshot !== null && 'delegatedInstitutionAuthors' in snapshot

interface PriorClaim {
  reviewNodeId: string | null
  submittedBy: string
  review_case: { status: string }
  primary_submission: { metadata_snapshot: unknown } | null
}

export const assertDelegatedClaimAvailable = (
  app: FastifyInstance,
  claim: PriorClaim | null,
  userId: string,
  unitId: string,
): void => {
  if (!claim) return
  if (
    claim.submittedBy === userId &&
    claim.reviewNodeId === unitId &&
    claim.review_case.status === 'changes_requested' &&
    isDelegatedSnapshot(claim.primary_submission?.metadata_snapshot)
  )
    return
  throw app.httpErrors.conflict('This institution already has a submission for this paper')
}

export const delegatedAuthors = async (
  app: FastifyInstance,
  tx: Prisma.TransactionClient,
  institutionId: string,
  userId: string,
  input: Delegation,
): Promise<Array<{ id: string; name: string }>> => {
  const delegates = await eligibleGrantPeople(tx, institutionId, 'unit_submitter', input.unitId)
  if (!delegates.some((person) => person.userId === userId))
    throw app.httpErrors.forbidden('No active submission grant in this unit')
  if (!(await hasGovernedReview(tx, institutionId, 'paper')))
    throw app.httpErrors.conflict(
      'Configure the library final review workflow before delegated intake',
    )
  const numbers = input.identifiers.map(normalizeInstitutionInternalId)
  if (!numbers.length || numbers.some((n) => !n) || new Set(numbers).size !== numbers.length)
    throw app.httpErrors.badRequest('Distinct institutional author identifiers are required')
  const matches = await tx.institution_person_identifiers.findMany({
    where: {
      institutionId,
      normalizedValue: { in: numbers },
      revokedAt: null,
      person: {
        is_active: true,
        manually_suspended: false,
        lifecycle_status: 'active',
        appointments: {
          some: {
            ...activeAppointmentWhere(),
            position: { nodeId: input.unitId, is_active: true, node: { is_active: true } },
          },
        },
      },
    },
    select: { normalizedValue: true, person: { select: { id: true, name: true } } },
  })
  if (
    matches.length !== numbers.length ||
    new Set(matches.map((m) => m.person.id)).size !== numbers.length
  )
    throw app.httpErrors.conflict('One or more authors could not be verified within this unit')
  const byNumber = new Map(matches.map((m) => [m.normalizedValue, m.person]))
  return numbers.map((n) => byNumber.get(n)!)
}
