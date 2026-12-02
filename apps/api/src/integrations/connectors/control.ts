import type { FastifyInstance } from 'fastify'
import type { Static } from 'typebox'
import { Check } from 'typebox/value'
import { lockMutationScope } from '../../utils/advisory-lock'
import { controlRequest, reportSchema } from './schema'

export const manageChecks = async (
  app: FastifyInstance,
  institutionId: string,
  userId: string,
  id: string,
  command: Static<typeof controlRequest>,
): Promise<void> => {
  await app.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'institution-identity', institutionId)
    await lockMutationScope(tx, 'credentials', 'report:' + id)
    const actor = await tx.users.findUnique({
      where: { id: userId },
      select: { platform_role: true },
    })
    const membership = await tx.institution_memberships.findUnique({
      where: { institutionId_userId: { institutionId, userId } },
      select: { role: true },
    })
    if (actor?.platform_role !== 'platform_admin' && membership?.role !== 'owner')
      throw app.httpErrors.forbidden('Owner authorization required')
    const now = new Date()
    const b = await tx.institution_connector_reports.findFirst({
      where: {
        credentialId: id,
        reporter: {
          institutionId,
          revokedAt: null,
          expiresAt: { gt: now },
          scopes: { equals: ['integrations:report'] },
        },
      },
    })
    if (!b) throw app.httpErrors.notFound('Reporter not found')
    const capable =
      Check(reportSchema, b.snapshot) &&
      b.snapshot.schemaVersion === 2 &&
      b.snapshot.policy.managedHealthChecks
    if (command.action !== 'disable' && !capable)
      throw app.httpErrors.conflict('Adapter has not enabled managed health checks')
    if (!b.controlEnabled && !['enable', 'disable'].includes(command.action))
      throw app.httpErrors.forbidden('Enable health checks first')
    if (
      (command.action === 'enable' && b.controlEnabled) ||
      (command.action === 'disable' && !b.controlEnabled)
    )
      return
    if (command.action === 'check' && b.requestedAt) return
    if (
      command.action === 'schedule' &&
      (+new Date(command.nextCheckAt) <= +now ||
        +new Date(command.nextCheckAt) > +now + 366 * 86400000)
    )
      throw app.httpErrors.badRequest('Choose a future check within one year')
    const data =
      command.action === 'schedule'
        ? { intervalMinutes: command.intervalMinutes, nextCheckAt: new Date(command.nextCheckAt) }
        : command.action === 'check'
          ? { requestedAt: now }
          : {
              controlEnabled: command.action === 'enable',
              requestedAt: null,
              nextCheckAt:
                command.action === 'enable' ? new Date(+now + b.intervalMinutes * 60000) : null,
            }
    await tx.institution_connector_reports.update({ where: { credentialId: id }, data })
    await tx.institution_identity_events.create({
      data: {
        institutionId,
        actorUserId: userId,
        action: 'connector_health_' + command.action,
        notes:
          command.action === 'schedule'
            ? id + ' ' + command.intervalMinutes + 'm ' + command.nextCheckAt
            : id,
      },
    })
  })
}

// An authenticated adapter can lease only a read-only health check for its own credential.
export const takeHealthCheck = async (
  app: FastifyInstance,
  institutionId: string,
  credentialId: string,
  clientId: string,
): Promise<boolean> =>
  app.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'credentials', 'report:' + credentialId)
    const now = new Date()
    const b = await tx.institution_connector_reports.findFirst({
      where: {
        credentialId,
        reporter: {
          clientId,
          institutionId,
          revokedAt: null,
          expiresAt: { gt: now },
          scopes: { equals: ['integrations:report'] },
        },
      },
    })
    if (!b) throw app.httpErrors.forbidden('Not the bound reporter')
    if (
      !b.controlEnabled ||
      !Check(reportSchema, b.snapshot) ||
      b.snapshot.schemaVersion !== 2 ||
      !b.snapshot.policy.managedHealthChecks
    )
      return false
    const due = b.nextCheckAt && +b.nextCheckAt <= +now
    if ((!b.requestedAt && !due) || (b.dispatchedAt && +now - +b.dispatchedAt < 60000)) return false
    // Anchor periodic checks to the saved schedule, not to manual requests or polling drift.
    const intervalMs = b.intervalMinutes * 60000
    const nextCheckAt =
      due && b.nextCheckAt
        ? new Date(
            +b.nextCheckAt + (1 + Math.floor((+now - +b.nextCheckAt) / intervalMs)) * intervalMs,
          )
        : b.nextCheckAt
    await tx.institution_connector_reports.update({
      where: { credentialId },
      data: { requestedAt: null, dispatchedAt: now, nextCheckAt },
    })
    return true
  })
