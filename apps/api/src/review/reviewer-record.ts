import { createHash } from 'node:crypto'
import { Type, type Static } from 'typebox'
import type { FastifyInstance } from 'fastify'
import { requireIdentityAdmin } from '../identity/service'
import { assertPermissionManager, permissionContext } from '../administrators/access'
import { lockMutationScope } from '../utils/advisory-lock'
import {
  normalizeInstitutionInternalId,
  upsertInstitutionPerson,
} from '../utils/institution-people'

const text = (maxLength: number) =>
  Type.String({ minLength: 1, maxLength, pattern: '^\\S(?:[^\\r\\n]*\\S)?$' })
export const ReviewerRecordSchema = Type.Object(
  {
    record: Type.Object(
      {
        format: Type.Literal('scholar-reviewer-1'),
        internalId: text(100),
        name: text(100),
        unitCode: text(100),
        unitName: text(200),
        position: text(100),
        status: Type.Literal('active'),
        observedAt: Type.String({ format: 'date-time' }),
      },
      { additionalProperties: false },
    ),
    confirm: Type.Optional(Type.String({ pattern: '^[a-f0-9]{64}$' })),
  },
  { additionalProperties: false },
)

const hash = (items: unknown): string =>
  createHash('sha256').update(JSON.stringify(items)).digest('hex')

export const importReviewer = async (
  app: FastifyInstance,
  slug: string,
  userId: string,
  planId: string,
  input: Static<typeof ReviewerRecordSchema>,
) => {
  const { institutionId } = await requireIdentityAdmin(app, slug, userId)
  return app.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'institution-identity', institutionId)
    await assertPermissionManager(app, tx, institutionId, userId)
    const { record: r } = input
    const age = Date.now() - Date.parse(r.observedAt)
    if (!Number.isFinite(age) || age < -300000 || age > 86400000)
      throw app.httpErrors.conflict('Request a fresh reviewer record')
    const normalizedId = normalizeInstitutionInternalId(r.internalId)
    const plan = await tx.institution_reviewer_plans.findFirst({
      where: { id: planId, institutionId, normalizedId },
    })
    if (!plan || (plan.endsAt && plan.endsAt <= new Date()))
      throw app.httpErrors.conflict('Record does not match a pending assignment')

    if (await tx.institution_directory_sources.count({ where: { institutionId } }))
      throw app.httpErrors.conflict('Use the managed personnel directory')
    const collision = await tx.institution_people.findFirst({
      where: {
        institutionId,
        OR: [
          { normalizedInternalId: normalizedId },
          { name: { equals: r.name, mode: 'insensitive' } },
        ],
      },
    })
    if (
      collision ||
      (await tx.institution_person_identifiers.count({
        where: { institutionId, normalizedValue: normalizedId },
      }))
    )
      throw app.httpErrors.conflict('Verify existing identities before importing')
    const nodes = await tx.institution_org_nodes.findMany({
      where: { institutionId, OR: [{ code: r.unitCode }, { name: r.unitName }] },
      take: 2,
    })
    const node = nodes[0]
    if (
      nodes.length > 1 ||
      (node && (!node.is_active || node.code !== r.unitCode || node.name !== r.unitName)) ||
      (plan.nodeId && node?.id !== plan.nodeId)
    )
      throw app.httpErrors.conflict('Verify the matching active unit')
    const key = 'reviewer:' + hash([r.unitCode, r.position])
    const position = await tx.institution_org_positions.findFirst({ where: { institutionId, key } })
    if (
      position &&
      (!position.is_active ||
        position.nodeId !== node?.id ||
        position.name !== r.position ||
        position.can_review_content)
    )
      throw app.httpErrors.conflict('Verify the matching active position')
    const digest = hash([userId, institutionId, plan.id, r, node?.id, position?.id])
    if (input.confirm === undefined) return { digest, personId: null, nodeId: node?.id ?? null }
    if (input.confirm !== digest)
      throw app.httpErrors.conflict('Reviewer record changed; preview again')
    await permissionContext(tx, {
      actorUserId: userId,
      institutionId,
      source: 'organization_structure',
      reason: 'Confirmed targeted record for reviewer plan ' + planId,
    })
    const person = await upsertInstitutionPerson(tx, {
      institutionId,
      internalId: r.internalId,
      name: r.name,
      source: 'reviewer_plan',
      actorUserId: userId,
    })
    const unit =
      node ??
      (await tx.institution_org_nodes.create({
        data: {
          institutionId,
          key: 'reviewer:' + hash(r.unitCode),
          code: r.unitCode,
          name: r.unitName,
          createdBy: userId,
        },
      }))
    const job =
      position ??
      (await tx.institution_org_positions.create({
        data: { institutionId, nodeId: unit.id, key, name: r.position, can_review_content: false },
      }))
    await tx.institution_org_appointments.create({
      data: {
        institutionId,
        positionId: job.id,
        personId: person.id,
        key: 'reviewer:' + hash([job.id, person.id]),
        title: r.position,
      },
    })
    await tx.institution_identity_events.create({
      data: {
        institutionId,
        personId: person.id,
        actorUserId: userId,
        action: 'reviewer_record_imported',
        notes: JSON.stringify({
          planId,
          unit: unit.id,
          position: job.id,
          observedAt: r.observedAt,
          digest,
        }),
      },
    })
    return { digest, personId: person.id, nodeId: unit.id }
  })
}
