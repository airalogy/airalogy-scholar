import { Type } from 'typebox'
import {
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import { assertPermissionManager } from '../../../administrators/access'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { getInstitutionAccessById } from '../../../utils/permissions'
import { lockMutationScope } from '../../../utils/advisory-lock'
import { Filters, Report, report } from '../../../resource-access/report'
import { Policy, readPolicy } from '../../../resource-access/policy'

const reason = Type.String({ minLength: 3, maxLength: 500, pattern: '\\S' })
const revision = Type.Integer({ minimum: 0, maximum: 2147483646 })
const ok = { 200: Type.Object({ code: Type.Literal(0) }) }
export const resourceAccessRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.setValidatorCompiler(TypeBoxValidatorCompiler)
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
  })
  app.get(
    '/resource-access',
    {
      schema: {
        querystring: Filters,
        response: { 200: Type.Object({ code: Type.Literal(0), data: Report }) },
      },
    },
    async (req) => {
      const { id } = await getConfiguredInstitution(app)
      const access = await getInstitutionAccessById(app, req.user.userId, id)
      const manage =
        access.institution_role === 'owner' || access.platform_role === 'platform_admin'
      if (!access.can_edit_content || (!manage && (req.query.view !== 'overview' || req.query.q)))
        throw app.httpErrors.forbidden('Insufficient access')
      const data = await app.prisma.$transaction(
        async (tx) => {
          await assertPermissionManager(
            app,
            tx,
            id,
            req.user.userId,
            manage ? ['owner'] : ['member'],
          )
          return report(tx, id, manage, req.query)
        },
        { isolationLevel: 'RepeatableRead', timeout: 15000 },
      )
      return { code: 0 as const, data }
    },
  )
  app.put(
    '/resource-access/policy',
    {
      schema: {
        body: Type.Object({ revision, settings: Policy, reason }, { additionalProperties: false }),
        response: ok,
      },
    },
    async (req) => {
      const { id: institutionId } = await getConfiguredInstitution(app)
      const actorId = req.user.userId
      const { settings, revision, reason } = req.body
      if (
        reason.trim().length < 3 ||
        settings.downloads10 > settings.downloads24 ||
        settings.unique10 > settings.unique24 ||
        settings.theses24 > settings.unique24
      )
        throw app.httpErrors.badRequest('Check the reason and rolling limits')
      await app.prisma.$transaction(async (tx) => {
        await lockMutationScope(tx, 'institution-identity', institutionId)
        await assertPermissionManager(app, tx, institutionId, actorId)
        const current = await readPolicy(tx, institutionId)
        if (current.revision !== revision)
          throw app.httpErrors.conflict('Policy changed. Refresh to review')
        const next = { revision: revision + 1, settings, updatedAt: new Date() }
        await tx.resource_access_policies.upsert({
          where: { institutionId },
          create: { institutionId, ...next },
          update: next,
        })
        await tx.resource_access_actions.create({
          data: {
            institutionId,
            actorId,
            action: 'policy',
            reason: reason.trim(),
            settings: { before: current.settings, after: settings, revision: next.revision },
          },
        })
      })
      return { code: 0 as const }
    },
  )
  app.post(
    '/resource-access/accounts/:id',
    {
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object(
          {
            revision,
            reason,
            action: Type.Union([
              Type.Literal('hold'),
              Type.Literal('boost'),
              Type.Literal('reset'),
            ]),
            minutes: Type.Integer({ minimum: 0, maximum: 10080 }),
          },
          { additionalProperties: false },
        ),
        response: ok,
      },
    },
    async (req) => {
      const { id: institutionId } = await getConfiguredInstitution(app)
      const actorId = req.user.userId
      const targetId = req.params.id
      const { minutes, action, reason, revision } = req.body
      if (reason.trim().length < 3 || (action === 'reset') !== (minutes === 0))
        throw app.httpErrors.badRequest('Reason and duration required')
      await app.prisma.$transaction(async (tx) => {
        await lockMutationScope(tx, 'institution-identity', institutionId)
        await assertPermissionManager(app, tx, institutionId, actorId)
        if (actorId === targetId) throw app.httpErrors.forbidden('Cannot adjust your own access')
        await lockMutationScope(tx, 'download', targetId)
        const target = await tx.file_access_audits.findFirst({
          where: { institutionId, userId: targetId },
          select: { id: true },
        })
        if (!target) throw app.httpErrors.notFound('Account not found')
        const previous = await tx.resource_access_actions.findFirst({
          where: { institutionId, targetId },
          orderBy: { id: 'desc' },
        })
        if ((previous?.id ?? 0) !== revision)
          throw app.httpErrors.conflict('A newer intervention exists')
        if (
          previous?.action === 'hold' &&
          previous.until &&
          previous.until > new Date() &&
          action === 'boost'
        )
          throw app.httpErrors.conflict('End the suspension first')
        await tx.resource_access_actions.create({
          data: {
            institutionId,
            actorId,
            targetId,
            action,
            reason: reason.trim(),
            until: minutes ? new Date(Date.now() + minutes * 60000) : null,
          },
        })
      })
      return { code: 0 as const }
    },
  )
}
