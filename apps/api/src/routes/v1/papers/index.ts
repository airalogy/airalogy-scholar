import { Type } from 'typebox'
import {
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import { resolvePaperScope } from '../../papers/service.paper'
import { requireNormalizedDoi } from '../../../utils/doi'
import { assertFeatureEnabled } from '../../../utils/deployment'
import { hasGovernedReview, reviewMode } from '../../../review/configuration'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { getInstitutionAccessById } from '../../../utils/permissions'
import { delegatedRoutes } from './delegated'

const routes: FastifyPluginAsyncTypebox = async (fastify) => {
  fastify.setValidatorCompiler(TypeBoxValidatorCompiler)
  await fastify.register(delegatedRoutes)
  fastify.get(
    '/review-mode',
    {
      schema: {
        response: {
          200: Type.Object({
            code: Type.Literal(0),
            data: Type.Union([
              Type.Null(),
              Type.Object({
                mode: Type.Union([
                  Type.Literal('simple'),
                  Type.Literal('bound'),
                  Type.Literal('governed'),
                ]),
                pending: Type.Integer(),
              }),
            ]),
          }),
        },
      },
    },
    async (req) => {
      const inst = await getConfiguredInstitution(fastify)
      const access = await getInstitutionAccessById(fastify, req.user.userId, inst.id)
      if (!access.can_review_content) return { code: 0 as const, data: null }
      const [mode, pending] = await Promise.all([
        reviewMode(fastify.prisma, inst.id, 'paper'),
        fastify.prisma.content_review_cases.count({
          where: { institutionId: inst.id, content_type: 'paper', status: 'pending_review' },
        }),
      ])
      return { code: 0 as const, data: { mode, pending } }
    },
  )
  fastify.post(
    '/submission-check',
    {
      schema: {
        body: Type.Object(
          {
            doi: Type.String({ minLength: 1, maxLength: 200 }),
            institutionId: Type.String({ format: 'uuid' }),
            labId: Type.Optional(Type.String({ format: 'uuid' })),
          },
          { additionalProperties: false },
        ),
        response: {
          200: Type.Object({
            code: Type.Literal(0),
            data: Type.Object({
              action: Type.Union([
                Type.Literal('new'),
                Type.Literal('resubmit'),
                Type.Literal('change_request'),
                Type.Literal('pending'),
                Type.Literal('archived'),
              ]),
              paperId: Type.Union([Type.String({ format: 'uuid' }), Type.Null()]),
            }),
          }),
        },
      },
    },
    async (request) => {
      assertFeatureEnabled(fastify, 'paperUpload', 'Paper upload is unavailable')
      const doi = requireNormalizedDoi(request.body.doi)
      const scope = await resolvePaperScope(
        fastify,
        request.user.userId,
        request.body.institutionId,
        request.body.labId,
      )
      const claim = await fastify.prisma.paper_claims.findFirst({
        where: { institutionId: scope.institutionId, paper: { doi } },
        include: { review_case: true },
      })
      if (!claim) return { code: 0 as const, data: { action: 'new' as const, paperId: null } }
      const status = claim.review_case.status
      const own = claim.submittedBy === request.user.userId
      const governed = await hasGovernedReview(fastify.prisma, scope.institutionId, 'paper')
      const action =
        status === 'approved' && governed
          ? ('change_request' as const)
          : status === 'archived'
            ? ('archived' as const)
            : own || !governed
              ? ('resubmit' as const)
              : ('pending' as const)
      return {
        code: 0 as const,
        data: { action, paperId: own || status === 'approved' ? claim.paperId : null },
      }
    },
  )
}
export default routes
