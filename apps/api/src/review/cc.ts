import { personNameFields, personName } from '../identity/names'
import type { FastifyInstance } from 'fastify'
import { Type, type Static } from 'typebox'
import { Check } from 'typebox/value'
import type { Prisma } from '../../prisma/generated/client'
import { activeAppointmentWhere } from '../directory/policy'
import { GovernedStepSchema, type GovernedStep } from './governance-schema'

export const CcRecipientSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  name: Type.String(),
  internalId: Type.Union([Type.String(), Type.Null()]),
  linked: Type.Boolean(),
  active: Type.Boolean(),
})
type CcRecipient = Static<typeof CcRecipientSchema>

// Resolve only saved selections, independently of the current people search or grants page.
export const ccIds = (step: unknown): string[] =>
  Check(GovernedStepSchema, step) ? (step.ccPersonIds ?? []) : []

export const ccRecipients = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  ids: string[],
): Promise<CcRecipient[]> => {
  const unique = [...new Set(ids)]
  if (!unique.length) return []
  const policy = await tx.institution_directory_policies.findUnique({ where: { institutionId } })
  const recipients: CcRecipient[] = []
  for (let i = 0; i < unique.length; i += 1000) {
    const people = await tx.institution_people.findMany({
      where: { institutionId, id: { in: unique.slice(i, i + 1000) } },
      select: {
        id: true,
        ...personNameFields(institutionId),
        internalId: true,
        userId: true,
        is_active: true,
        lifecycle_status: true,
        manually_suspended: true,
        directory_record: policy?.admissionMode === 'directory' && { select: { personId: true } },
        appointments: policy?.requireAppointment && {
          where: { institutionId, ...activeAppointmentWhere() },
          select: { id: true },
          take: 1,
        },
      },
    })
    for (const p of people)
      recipients.push({
        id: p.id,
        name: personName(p),
        internalId: /^legacy-(user|scholar):/i.test(p.internalId) ? null : p.internalId,
        linked: !!p.userId,
        active:
          p.is_active &&
          p.lifecycle_status === 'active' &&
          !p.manually_suspended &&
          (policy?.admissionMode !== 'directory' || !!p.directory_record) &&
          (!policy?.requireAppointment || p.appointments.length > 0),
      })
  }
  return recipients
}

export const validateCc = async (
  app: FastifyInstance,
  tx: Prisma.TransactionClient,
  institutionId: string,
  steps: GovernedStep[],
  draft: boolean,
): Promise<CcRecipient[]> => {
  const ids = new Set(steps.flatMap((step) => step.ccPersonIds ?? []))
  const people = await ccRecipients(tx, institutionId, [...ids])
  if (people.length !== ids.size)
    throw app.httpErrors.badRequest('Select CC recipients from this institution')
  if (
    steps.some((step) =>
      step.groups.some(
        (group) => group.kind === 'designated' && step.ccPersonIds?.includes(group.personId),
      ),
    )
  )
    throw app.httpErrors.badRequest('A designated reviewer cannot also be copied on the same stage')
  if (!draft && people.some((person) => !person.active))
    throw app.httpErrors.conflict('Remove unavailable CC recipients before enabling')
  return people
}
