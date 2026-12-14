import { personNameFields, personName } from '../identity/names'
import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../prisma/generated/client'
import type { IdentityAdmin } from '../identity/service'
import { permissionContext } from '../administrators/access'
import { activeAppointmentWhere, personAdmitted } from '../directory/policy'
import type { GovernedStep, NamedReviewer } from './governance-schema'

type Tx = Prisma.TransactionClient
interface ReviewInput {
  name: string
  steps: GovernedStep[]
}
type Material = 'paper' | 'degree_thesis'
interface Assignment {
  order: number
  personId: string
  name: string
  linked: boolean
  role: NamedReviewer['role']
  nodeId: string | null
  appointmentIds: string[]
}

export const checkAssignments = async (
  app: FastifyInstance,
  tx: Tx,
  admin: IdentityAdmin,
  content: Material,
  input: ReviewInput,
  revision: number,
  draft: boolean,
) => {
  const { institutionId } = admin
  const assignments: Assignment[] = []
  for (const [i, step] of input.steps.entries()) {
    for (const group of step.groups) {
      if (group.kind !== 'designated') continue
      delete group.grantId
      if (step.groups.length !== 1)
        throw app.httpErrors.badRequest('Use a single named reviewer per stage')
      const person = await tx.institution_people.findFirst({
        where: { id: group.personId, institutionId },
        select: {
          ...personNameFields(institutionId),
          id: true,
          userId: true,
          is_active: true,
          lifecycle_status: true,
          manually_suspended: true,
          appointments: {
            where: {
              institutionId,
              ...activeAppointmentWhere(),
              ...(group.nodeId
                ? { position: { is_active: true, nodeId: group.nodeId, node: { is_active: true } } }
                : {}),
            },
            select: { id: true },
            orderBy: { id: 'asc' },
          },
        },
      })
      if (!person) throw app.httpErrors.badRequest('Select a reviewer from this institution')
      if (draft) continue
      if (
        !person.is_active ||
        person.lifecycle_status !== 'active' ||
        person.manually_suspended ||
        !(await personAdmitted(tx, institutionId, person.id))
      )
        throw app.httpErrors.conflict('Reviewer is not currently eligible: ' + step.name)
      if (group.role === 'department' && !group.nodeId)
        throw app.httpErrors.conflict('Select a unit before enabling this stage: ' + step.name)
      if (group.nodeId && !person.appointments.length)
        throw app.httpErrors.conflict('Reviewer needs a valid appointment: ' + step.name)
      if (assignments.some((a) => a.personId === person.id))
        throw app.httpErrors.conflict('Choose different people for separate approval stages')
      assignments.push({
        order: i + 1,
        personId: person.id,
        name: personName(person),
        linked: !!person.userId,
        role: group.role,
        nodeId: group.nodeId ?? null,
        appointmentIds: person.appointments.map((a) => a.id),
      })
    }
  }
  const current = await tx.institution_reviewer_grants.findMany({
    where: { institutionId, workflowScope: { startsWith: content + ':' }, revokedAt: null },
    orderBy: { id: 'asc' },
  })
  const live = await tx.institution_review_workflows.findUnique({
    where: { institutionId_key: { institutionId, key: 'governed-' + content } },
    select: { id: true, updatedAt: true },
  })
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        admin.userId,
        institutionId,
        content,
        revision,
        input.name,
        input.steps,
        assignments,
        current.map((g) => g.id),
        live,
      ]),
    )
    .digest('hex')
  return { assignments, current, digest }
}

export const publishAssignments = async (
  tx: Tx,
  admin: IdentityAdmin,
  content: Material,
  input: ReviewInput,
  checked: Awaited<ReturnType<typeof checkAssignments>>,
): Promise<void> => {
  if (!checked.assignments.length && !checked.current.length) return
  const { institutionId, userId } = admin
  await permissionContext(tx, {
    actorUserId: userId,
    institutionId,
    source: 'reviewer_grant',
    reason: 'Workflow stage assignments: ' + content + ' / ' + input.name,
  })
  const now = new Date()
  const unchanged = new Map<number, string>()
  for (const grant of checked.current) {
    const keep = checked.assignments.find(
      (a) =>
        grant.workflowScope === content + ':' + a.order &&
        grant.role === 'stage_' + a.role &&
        grant.personId === a.personId &&
        grant.nodeId === a.nodeId &&
        (!grant.appointmentIds.length
          ? !a.appointmentIds.length
          : grant.appointmentIds.some((id) => a.appointmentIds.includes(id))),
    )
    if (keep) unchanged.set(keep.order, grant.id)
    else
      await tx.institution_reviewer_grants.update({
        where: { id: grant.id },
        data: { revokedAt: now, revokedBy: userId },
      })
  }
  for (const a of checked.assignments) {
    const group = input.steps[a.order - 1]!.groups[0]!
    if (group.kind !== 'designated') throw new Error('Reviewer configuration changed')
    group.grantId =
      unchanged.get(a.order) ??
      (
        await tx.institution_reviewer_grants.create({
          data: {
            institutionId,
            personId: a.personId,
            workflowScope: content + ':' + a.order,
            role: 'stage_' + a.role,
            nodeId: a.nodeId,
            startsAt: now,
            grantedBy: userId,
            appointmentIds: a.appointmentIds,
            notes: input.name + ' / ' + input.steps[a.order - 1]!.name,
          },
        })
      ).id
  }
}
