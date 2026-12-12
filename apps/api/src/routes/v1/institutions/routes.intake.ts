import { Type } from 'typebox'
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import { TypeBoxValidatorCompiler } from '@fastify/type-provider-typebox'
import { assertPermissionManager } from '../../../administrators/access'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { lockMutationScope } from '../../../utils/advisory-lock'
import { getIntakePolicy, requiresReview } from '../../../review/intake'
import { intakeQueueRoutes } from './routes.intake-queue'

const key = Type.Object({
  credentialId: Type.String({ format: 'uuid' }),
  kind: Type.Union([Type.Literal('paper'), Type.Literal('degree_thesis')]),
})
const audience = Type.Union([
  Type.Literal('public'),
  Type.Literal('institution'),
  Type.Literal('restricted'),
])
const configuration = Type.Object(
  {
    revision: Type.Integer({ minimum: 0, maximum: 2147483646 }),
    mode: Type.Union(['draft', 'collect', 'review', 'publish'].map((mode) => Type.Literal(mode))),
    metadata: audience,
    fulltext: audience,
    reason: Type.String({ minLength: 3, maxLength: 1000 }),
    confirmRelease: Type.Boolean(),
  },
  { additionalProperties: false },
)
const result = Type.Object({
  code: Type.Literal(0),
  data: Type.Object({
    requiresReview: Type.Boolean(),
    policy: Type.Union([
      Type.Null(),
      Type.Object({
        revision: Type.Integer(),
        mode: Type.String(),
        metadata: Type.String(),
        fulltext: Type.String(),
        reason: Type.String(),
      }),
    ]),
  }),
})

export const intakeRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.setValidatorCompiler(TypeBoxValidatorCompiler)
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
  })
  await app.register(intakeQueueRoutes)
  const path = '/intake/policies/:credentialId/:kind'
  app.get(path, { schema: { params: key, response: { 200: result } } }, async (req) => {
    const { id } = await getConfiguredInstitution(app)
    const { credentialId, kind } = req.params
    return app.prisma.$transaction(async (tx) => {
      await assertPermissionManager(app, tx, id, req.user.userId)
      const required = await requiresReview(app, tx, id, kind)
      const policy = await getIntakePolicy(tx, id, credentialId, kind)
      return { code: 0 as const, data: { requiresReview: required, policy } }
    })
  })
  app.put(
    path,
    { schema: { params: key, body: configuration, response: { 200: result } } },
    async (req) => {
      const { id: institutionId } = await getConfiguredInstitution(app)
      const { credentialId, kind } = req.params
      const { revision, mode, metadata, fulltext, reason, confirmRelease } = req.body
      const actorId = req.user.userId
      const publishing = mode === 'publish'
      if (
        reason.trim().length < 3 ||
        publishing !== confirmRelease ||
        publishing === (metadata === 'restricted') ||
        (fulltext !== 'restricted' && fulltext !== metadata) ||
        (kind === 'paper' && (fulltext !== 'restricted' || metadata === 'institution'))
      )
        throw app.httpErrors.badRequest('Invalid intake policy or missing publication confirmation')
      return app.prisma.$transaction(async (tx) => {
        await lockMutationScope(tx, 'institution-identity', institutionId)
        await assertPermissionManager(app, tx, institutionId, actorId)
        const required = await requiresReview(app, tx, institutionId, kind)
        if (required && (publishing || mode === 'collect'))
          throw app.httpErrors.conflict('An active institutional workflow requires review')
        const previous = await getIntakePolicy(tx, institutionId, credentialId, kind)
        if ((previous?.revision ?? 0) !== revision)
          throw app.httpErrors.conflict('Reload the current policy before saving')
        const source = await tx.institution_api_credentials.findFirst({
          where: {
            id: credentialId,
            institutionId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            scopes: { has: kind === 'paper' ? 'papers:import' : 'theses:import' },
          },
          select: { id: true },
        })
        if (!source) throw app.httpErrors.notFound('Active import credential required')
        const policy = await tx.institution_intake_policies.create({
          data: {
            credentialId,
            kind,
            institutionId,
            actorId,
            revision: revision + 1,
            mode,
            metadata,
            fulltext,
            reason: reason.trim(),
          },
        })
        return { code: 0 as const, data: { requiresReview: required, policy } }
      })
    },
  )
}
