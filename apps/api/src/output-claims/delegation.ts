import { personNameFields, personName } from '../identity/names'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../prisma/generated/client'
import { activeAppointmentWhere, personAdmitted } from '../directory/policy'
import type { OutputPolicy } from './contract'
type Tx = Prisma.TransactionClient
export type Grant = NonNullable<OutputPolicy['delegates']>[number]
export const appointment = async (
  tx: Tx,
  institutionId: string,
  personId: string,
  nodeId: string,
  id?: string,
) =>
  tx.institution_org_appointments.findFirst({
    where: {
      ...activeAppointmentWhere(),
      institutionId,
      personId,
      id,
      position: { institutionId, nodeId, is_active: true, node: { is_active: true } },
    },
    orderBy: { id: 'asc' },
    select: { id: true, position: { select: { node: { select: { name: true } } } } },
  })
export const validateGrants = async (
  app: FastifyInstance,
  tx: Tx,
  inst: string,
  grants: Grant[],
  prior: Grant[],
): Promise<Grant[]> => {
  const seen = new Set<string>(),
    out: Grant[] = []
  for (const g of grants) {
    const key = g.personId + ':' + g.nodeId
    if (seen.has(key)) throw app.httpErrors.badRequest('Duplicate unit delegate')
    seen.add(key)
    const saved = prior.find((x) => x.personId === g.personId && x.nodeId === g.nodeId)
    // Keeping an unchanged assignment must never renew its original appointment.
    if (saved?.appointmentId && saved.verify === g.verify) {
      out.push(saved)
      continue
    }
    const a = await appointment(tx, inst, g.personId, g.nodeId, saved?.appointmentId)
    const p = await tx.institution_people.findFirst({
      select: { id: true, ...personNameFields(inst) },
      where: {
        id: g.personId,
        institutionId: inst,
        is_active: true,
        manually_suspended: false,
        lifecycle_status: 'active',
        userId: { not: null },
      },
    })
    if (!a || !p || !(await personAdmitted(tx, inst, p.id)))
      throw app.httpErrors.badRequest(
        'Select an active member with an account and appointment in this unit',
      )
    out.push({
      personId: g.personId,
      nodeId: g.nodeId,
      verify: g.verify,
      personName: personName(p),
      nodeName: a.position.node.name,
      appointmentId: a.id,
    })
  }
  return out
}
export const delegatedUnits = async (tx: Tx, inst: string, user: string, policy: OutputPolicy) => {
  const result: Array<{ id: string; name: string; verify: boolean }> = []
  if (!policy.enabled || !policy.delegates?.length) return result
  const p = await tx.institution_people.findFirst({
    where: {
      institutionId: inst,
      userId: user,
      is_active: true,
      manually_suspended: false,
      lifecycle_status: 'active',
    },
  })
  if (!p || !(await personAdmitted(tx, inst, p.id))) return result
  for (const g of policy.delegates.filter((g) => g.personId === p.id && g.appointmentId)) {
    const a = await appointment(tx, inst, p.id, g.nodeId, g.appointmentId)
    if (a) result.push({ id: g.nodeId, name: a.position.node.name, verify: g.verify })
  }
  return result
}
