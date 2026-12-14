import type { Prisma, content_review_tasks } from '../../prisma/generated/client'
import { Check } from 'typebox/value'
import { GovernedStepSchema, type NamedReviewer } from './governance-schema'
import { activeAppointmentWhere, personAdmitted } from '../directory/policy'

export const eligibleGrantPeople = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  role: string,
  nodeId: string | null,
  scope?: { workflowScope: string; id: string; personId: string },
): Promise<Array<{ id: string; userId: string | null }>> => {
  const now = new Date()
  const policy = await tx.institution_directory_policies.findUnique({ where: { institutionId } })
  const grantWhere = {
    ...(scope ?? { workflowScope: null }),
    institutionId,
    role,
    nodeId,
    revokedAt: null,
    startsAt: { lte: now },
    OR: [{ endsAt: null }, { endsAt: { gt: now } }],
  }
  const people = await tx.institution_people.findMany({
    where: {
      institutionId,
      is_active: true,
      lifecycle_status: 'active',
      manually_suspended: false,
      ...(policy?.admissionMode === 'directory' ? { directory_record: { isNot: null } } : {}),
      reviewer_grants: { some: grantWhere },
      ...(nodeId
        ? {
            appointments: {
              some: {
                ...activeAppointmentWhere(now),
                position: { nodeId, is_active: true, node: { is_active: true } },
              },
            },
          }
        : {}),
    },
    select: {
      id: true,
      userId: true,
      reviewer_grants: { where: grantWhere, select: { appointmentIds: true } },
      appointments: {
        where: {
          ...activeAppointmentWhere(now),
          ...(nodeId ? { position: { nodeId, is_active: true, node: { is_active: true } } } : {}),
        },
        select: { id: true },
      },
    },
  })
  return people
    .filter((person) => {
      if (
        !nodeId &&
        !policy?.requireAppointment &&
        (!scope || !person.reviewer_grants[0]?.appointmentIds.length)
      )
        return true
      // A new appointment does not resurrect a grant from an ended appointment.
      const active = new Set(person.appointments.map((appointment) => appointment.id))
      return person.reviewer_grants.some((grant) =>
        grant.appointmentIds.some((id) => active.has(id)),
      )
    })
    .map(({ id, userId }) => ({ id, userId }))
}

export const eligibleNamed = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  step: { workflowId: string | null; step_order: number },
  group: NamedReviewer,
): Promise<boolean> => {
  if (!group.grantId || !step.workflowId) return false
  const workflow = await tx.institution_review_workflows.findFirst({
    where: {
      institutionId,
      id: step.workflowId,
      is_active: true,
      key: { in: ['governed-paper', 'governed-degree_thesis'] },
    },
    select: { key: true },
  })
  if (!workflow) return false
  const scope = {
    id: group.grantId,
    personId: group.personId,
    workflowScope: workflow.key.slice('governed-'.length) + ':' + step.step_order,
  }
  return (
    await eligibleGrantPeople(tx, institutionId, 'stage_' + group.role, group.nodeId ?? null, scope)
  ).some((p) => p.id === group.personId)
}

export const activeNamedTask = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  task: content_review_tasks,
): Promise<boolean> => {
  if (task.kind !== 'designated' || !task.assignedPersonId) return false
  const step = await tx.content_review_step_instances.findFirst({
    where: { id: task.stepId, institutionId },
  })
  if (!step || !Check(GovernedStepSchema, step.resolver_config)) return false
  const [group] = step.resolver_config.groups
  if (
    step.resolver_config.groups.length !== 1 ||
    group?.kind !== 'designated' ||
    group.personId !== task.assignedPersonId ||
    group.role !== task.role ||
    (group.nodeId ?? null) !== task.nodeId
  )
    return false
  return eligibleNamed(tx, institutionId, step, group)
}

export const canActOnTask = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  userId: string,
  task: content_review_tasks,
): Promise<boolean> => {
  if (
    task.kind === 'cc' ||
    task.status !== 'pending' ||
    task.exception ||
    (task.dueAt && task.dueAt <= new Date())
  )
    return false
  const person = await tx.institution_people.findUnique({
    where: { institutionId_userId: { institutionId, userId } },
  })
  if (!person || !(await personAdmitted(tx, institutionId, person.id))) return false
  const step = await tx.content_review_step_instances.findUnique({
    where: { id: task.stepId },
    select: { review_case: { select: { content_type: true, subjectId: true, submittedBy: true } } },
  })
  if (step?.review_case.content_type === 'change_request') {
    const challenged = await tx.institution_output_candidates.findUnique({
      where: { correctionChangeId: step.review_case.subjectId },
    })
    if (
      challenged &&
      (challenged.unitVerifierId === userId ||
        (challenged.history as unknown as Array<{ actor: string; action: string }>).some(
          (e) => e.actor === userId && e.action === 'approve',
        ))
    )
      return false
  }
  if (task.assignedPersonId && task.assignedPersonId !== person.id) return false
  if (task.kind === 'author') return task.personId === person.id
  if (task.kind === 'relationship') {
    if (task.personId !== person.id || !task.subjectPersonId) return false
    const now = new Date()
    if (
      !(await tx.institution_person_relations.count({
        where: {
          institutionId,
          personId: task.subjectPersonId,
          relatedPersonId: person.id,
          kind: task.role ?? '',
          status: 'active',
          supersededAt: null,
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
            { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
          ],
        },
      }))
    )
      return false
  }
  if (!task.role) return false
  if (step?.review_case.submittedBy === userId) return false
  if (task.kind === 'designated')
    return !!step && task.assignedPersonId === person.id && activeNamedTask(tx, institutionId, task)
  const eligible = await eligibleGrantPeople(tx, institutionId, task.role, task.nodeId)
  return eligible.some((item) => item.id === person.id)
}
