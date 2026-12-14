import { personNameFields, personName } from '../identity/names'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../prisma/generated/client'
import { Type, type Static } from 'typebox'
import { ReviewerGrantSchema } from './governance-schema'
import { createReviewerGrant } from './administration'
import { requireIdentityAdmin, type IdentityAdmin } from '../identity/service'
import { assertPermissionManager } from '../administrators/access'
import { normalizeInstitutionInternalId } from '../utils/institution-identifiers'
import { lockMutationScope } from '../utils/advisory-lock'

export const PlanSchema = Type.Object(
  {
    internalId: Type.String({ minLength: 1, maxLength: 100, pattern: '\\S' }),
    role: ReviewerGrantSchema.properties.role,
    nodeId: ReviewerGrantSchema.properties.nodeId,
    endsAt: ReviewerGrantSchema.properties.endsAt,
    notes: Type.String({ minLength: 1, maxLength: 2000, pattern: '\\S' }),
  },
  { additionalProperties: false },
)
const uuid = Type.String({ format: 'uuid' })
export const ConfirmPlan = Type.Object(
  {
    personId: uuid,
    identifierId: uuid,
    version: Type.Integer({ minimum: 1 }),
    nodeId: Type.Optional(uuid),
  },
  { additionalProperties: false },
)
const mutate = async <T>(
  app: FastifyInstance,
  slug: string,
  actor: string,
  action: (tx: Prisma.TransactionClient, admin: IdentityAdmin) => Promise<T>,
): Promise<T> => {
  const admin = await requireIdentityAdmin(app, slug, actor)
  return app.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'institution-identity', admin.institutionId)
    await assertPermissionManager(app, tx, admin.institutionId, actor)
    return action(tx, admin)
  })
}
interface PlanView {
  id: string
  internalId: string
  role: string
  nodeId: string | null
  endsAt: Date | null
  notes: string
  candidate: { personId: string; name: string; identifierId: string; version: number } | null
}
export const listPlans = async (
  app: FastifyInstance,
  institutionId: string,
  offset: number,
): Promise<PlanView[]> => {
  const plans = await app.prisma.institution_reviewer_plans.findMany({
    where: { institutionId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
    skip: offset,
  })
  const matches = await app.prisma.institution_person_identifiers.findMany({
    where: {
      institutionId,
      normalizedValue: { in: plans.map((plan) => plan.normalizedId) },
      isPrimary: true,
      revokedAt: null,
      person: { is_active: true, lifecycle_status: 'active', manually_suspended: false },
    },
    select: {
      normalizedValue: true,
      id: true,
      version: true,
      person: { select: { id: true, ...personNameFields(institutionId) } },
    },
  })
  const byId = new Map(matches.map((match) => [match.normalizedValue, match]))
  return plans.map((plan) => {
    const match = byId.get(plan.normalizedId)
    return {
      id: plan.id,
      internalId: plan.internalId,
      role: plan.role,
      nodeId: plan.nodeId,
      endsAt: plan.endsAt,
      notes: plan.notes,
      candidate: match
        ? {
            personId: match.person.id,
            name: personName(match.person),
            identifierId: match.id,
            version: match.version,
          }
        : null,
    }
  })
}
export const savePlan = async (
  app: FastifyInstance,
  slug: string,
  actor: string,
  input: Static<typeof PlanSchema>,
): Promise<string> =>
  mutate(app, slug, actor, async (tx, { institutionId }) => {
    const internalId = input.internalId.trim()
    const normalizedId = normalizeInstitutionInternalId(internalId)
    const nodeId = input.nodeId ?? null
    if (
      nodeId &&
      (['supervisor', 'responsible'].includes(input.role) ||
        !(await tx.institution_org_nodes.count({
          where: { id: nodeId, institutionId, is_active: true },
        })))
    )
      throw app.httpErrors.badRequest('Invalid unit scope')
    const endsAt = input.endsAt ? new Date(input.endsAt) : null
    if (endsAt && endsAt <= new Date()) throw app.httpErrors.badRequest('Plan already expired')
    if (
      await tx.institution_reviewer_plans.count({
        where: { institutionId, normalizedId, role: input.role, nodeId },
      })
    )
      throw app.httpErrors.conflict('A plan already exists for this ID, role and scope')
    const plan = await tx.institution_reviewer_plans.create({
      data: { ...input, institutionId, internalId, normalizedId, nodeId, endsAt },
    })
    await tx.institution_identity_events.create({
      data: {
        institutionId,
        actorUserId: actor,
        action: 'reviewer_plan_created',
        notes: JSON.stringify({
          id: plan.id,
          internalId,
          role: input.role,
          nodeId,
          reason: input.notes,
        }).slice(0, 2000),
      },
    })
    return plan.id
  })
export const closePlan = async (
  app: FastifyInstance,
  slug: string,
  actor: string,
  planId: string,
  confirmation?: Static<typeof ConfirmPlan>,
): Promise<void> => {
  await mutate(app, slug, actor, async (tx, admin) => {
    const { institutionId } = admin
    const plan = await tx.institution_reviewer_plans.findFirst({
      where: { id: planId, institutionId },
    })
    if (!plan) throw app.httpErrors.notFound('Plan no longer exists')
    if (confirmation) {
      const match = await tx.institution_person_identifiers.findFirst({
        where: {
          institutionId,
          normalizedValue: plan.normalizedId,
          isPrimary: true,
          revokedAt: null,
          id: confirmation.identifierId,
          version: confirmation.version,
          personId: confirmation.personId,
        },
      })
      if (!match) throw app.httpErrors.conflict('Identifier changed; verify the person again')
      if (plan.nodeId && confirmation.nodeId && plan.nodeId !== confirmation.nodeId)
        throw app.httpErrors.conflict('Planned scope changed')
      if (
        !plan.nodeId &&
        confirmation.nodeId &&
        !['department', 'unit_submitter'].includes(plan.role)
      )
        throw app.httpErrors.conflict('Planned scope changed')
      const nodeId = plan.nodeId ?? confirmation.nodeId
      if (
        await tx.institution_reviewer_grants.count({
          where: {
            institutionId,
            personId: match.personId,
            workflowScope: null,
            role: plan.role,
            nodeId: nodeId ?? null,
            revokedAt: null,
            OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }],
          },
        })
      )
        throw app.httpErrors.conflict(
          'A grant already exists; review it and cancel the duplicate plan',
        )
      await createReviewerGrant(app, tx, admin, {
        personId: match.personId,
        role: plan.role as Static<typeof PlanSchema>['role'],
        nodeId,
        startsAt: new Date().toISOString(),
        endsAt: plan.endsAt?.toISOString() ?? null,
        notes: plan.notes,
      })
    }
    await tx.institution_reviewer_plans.delete({ where: { id: planId } })
    await tx.institution_identity_events.create({
      data: {
        institutionId,
        actorUserId: actor,
        personId: confirmation?.personId,
        action: confirmation ? 'reviewer_plan_confirmed' : 'reviewer_plan_cancelled',
        notes: planId,
      },
    })
  })
}
