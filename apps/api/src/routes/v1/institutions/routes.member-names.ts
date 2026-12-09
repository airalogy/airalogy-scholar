import {
  Type,
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import { rosterScope } from '../../../roster/service'
import { lockMutationScope } from '../../../utils/advisory-lock'
import { assertPermissionManager } from '../../../administrators/access'

const name = Type.Union([
  Type.String({ minLength: 1, maxLength: 100, pattern: '\\S' }),
  Type.Null(),
])
export const memberNameRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.setValidatorCompiler(TypeBoxValidatorCompiler)
  app.put(
    '/:slug/members/:userId/display-name',
    {
      schema: {
        params: Type.Object({ slug: Type.String(), userId: Type.String({ format: 'uuid' }) }),
        body: Type.Object(
          {
            displayName: name,
            expectedName: name,
            reason: Type.String({ minLength: 1, maxLength: 500, pattern: '\\S' }),
          },
          { additionalProperties: false },
        ),
        response: { 200: Type.Object({ code: Type.Literal(0), data: Type.Null() }) },
      },
    },
    async (req) => {
      const actor = req.user.userId
      const institutionId = await rosterScope(app, req.params.slug, actor)
      const userId = req.params.userId
      await app.prisma.$transaction(async (tx) => {
        await lockMutationScope(tx, 'institution-identity', institutionId)
        const target = await tx.institution_memberships.findUnique({
          where: { institutionId_userId: { institutionId, userId } },
          include: { user: { select: { platform_role: true } } },
        })
        if (!target) throw app.httpErrors.notFound('Member not found')
        await assertPermissionManager(app, tx, institutionId, actor, [target.role])
        if (
          target.user.platform_role === 'platform_admin' &&
          (await tx.users.findUnique({ where: { id: actor } }))?.platform_role !== 'platform_admin'
        )
          throw app.httpErrors.forbidden()
        const displayName = req.body.displayName?.trim() ?? null
        if (req.body.expectedName !== target.displayName)
          throw app.httpErrors.conflict('Member display name changed; reload before editing')
        if (displayName === target.displayName) return
        const updated = await tx.institution_memberships.updateMany({
          where: { id: target.id, displayName: req.body.expectedName, role: target.role },
          data: { displayName },
        })
        if (!updated.count)
          throw app.httpErrors.conflict('Membership changed; reload before editing')
        const person = await tx.institution_people.findUnique({
          where: { institutionId_userId: { institutionId, userId } },
          select: { id: true },
        })
        await tx.institution_identity_events.create({
          data: {
            institutionId,
            personId: person?.id,
            actorUserId: actor,
            action: 'member_display_name_changed',
            notes: JSON.stringify({
              userId,
              from: target.displayName,
              to: displayName,
              reason: req.body.reason.trim(),
            }),
          },
        })
      })
      return { code: 0 as const, data: null }
    },
  )
}
