import { Type } from 'typebox'
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { assertFeatureEnabled } from '../../../utils/deployment'
import { requireNormalizedDoi } from '../../../utils/doi'
import { assertDelegatedClaimAvailable, delegatedAuthors } from '../../../review/delegated-intake'
import { eligibleGrantPeople } from '../../../review/authorization'
import { createPaper } from '../../papers/service.create'

const unit = Type.Object({ id: Type.String({ format: 'uuid' }), name: Type.String() })
const request = Type.Object(
  {
    unitId: Type.String({ format: 'uuid' }),
    identifiers: Type.Array(Type.String({ minLength: 1, maxLength: 100 }), {
      minItems: 1,
      maxItems: 50,
    }),
    title: Type.String({ minLength: 1, maxLength: 500, pattern: '\\S' }),
    doi: Type.String({ minLength: 1, maxLength: 100, pattern: '^10\\.\\d{4,9}/\\S+$' }),
    publishYear: Type.Integer({ minimum: 1000, maximum: 9999 }),
    paperType: Type.Integer({ minimum: 0, maximum: 6 }),
    language: Type.Integer({ minimum: 0, maximum: 5 }),
  },
  { additionalProperties: false },
)
const envelope = <T extends Parameters<typeof Type.Array>[0]>(data: T) =>
  Type.Object({ code: Type.Literal(0), data })
export const delegatedRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/delegated/units',
    {
      schema: {
        response: {
          200: envelope(Type.Object({ institutionId: Type.String(), units: Type.Array(unit) })),
        },
      },
    },
    async (req) => {
      assertFeatureEnabled(app, 'paperUpload', 'Paper upload is unavailable')
      const institution = await getConfiguredInstitution(app)
      const grants = await app.prisma.institution_reviewer_grants.findMany({
        where: {
          institutionId: institution.id,
          role: 'unit_submitter',
          revokedAt: null,
          person: { userId: req.user.userId },
        },
        distinct: ['nodeId'],
        select: { nodeId: true },
      })
      const active: string[] = []
      for (const { nodeId } of grants) {
        if (
          nodeId &&
          (await eligibleGrantPeople(app.prisma, institution.id, 'unit_submitter', nodeId)).some(
            (p) => p.userId === req.user.userId,
          )
        )
          active.push(nodeId)
      }
      const units = await app.prisma.institution_org_nodes.findMany({
        where: { id: { in: active }, institutionId: institution.id, is_active: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      })
      return { code: 0 as const, data: { institutionId: institution.id, units } }
    },
  )
  app.post(
    '/delegated/preview',
    {
      schema: {
        body: request,
        response: { 200: envelope(Type.Object({ names: Type.Array(Type.String()) })) },
      },
    },
    async (req) => {
      assertFeatureEnabled(app, 'paperUpload', 'Paper upload is unavailable')
      const institution = await getConfiguredInstitution(app)
      const authors = await delegatedAuthors(
        app,
        app.prisma,
        institution.id,
        req.user.userId,
        req.body,
      )
      const doi = requireNormalizedDoi(req.body.doi)
      const claim = await app.prisma.paper_claims.findFirst({
        where: { institutionId: institution.id, paper: { doi } },
        select: {
          submittedBy: true,
          reviewNodeId: true,
          review_case: { select: { status: true } },
          primary_submission: { select: { metadata_snapshot: true } },
        },
      })
      assertDelegatedClaimAvailable(app, claim, req.user.userId, req.body.unitId)
      return { code: 0 as const, data: { names: authors.map((a) => a.name) } }
    },
  )
  app.post(
    '/delegated/submit',
    {
      schema: {
        body: Type.Object(
          {
            ...request.properties,
            byline: Type.Array(Type.String({ minLength: 1, maxLength: 500 }), {
              minItems: 1,
              maxItems: 5000,
            }),
            venue: Type.Optional(Type.String({ maxLength: 500 })),
            authorsComplete: Type.Literal(true),
            idempotencyKey: Type.String({ format: 'uuid' }),
            fileId: Type.Optional(Type.String({ format: 'uuid' })),
          },
          { additionalProperties: false },
        ),
        response: { 200: envelope(Type.Object({ claimId: Type.String(), status: Type.String() })) },
      },
    },
    async (req) => {
      assertFeatureEnabled(app, 'paperUpload', 'Paper upload is unavailable')
      const institution = await getConfiguredInstitution(app)
      const b = req.body
      const paper = await createPaper(
        app,
        {
          title: b.title.trim(),
          doi: b.doi,
          publish_year: b.publishYear,
          paper_type: b.paperType,
          authors: b.byline.map((name, index) => ({ name, order: index + 1 })),
          authors_complete: b.authorsComplete,
          journal_name: [0, 2].includes(b.paperType) ? b.venue : undefined,
          conference_name: b.paperType === 1 ? b.venue : undefined,
          preprint_platform: b.paperType === 6 ? b.venue : undefined,
          language: b.language,
          institution_id: institution.id,
          review_node_id: b.unitId,
          oss_file_id: b.fileId,
        },
        req.user.userId,
        b.idempotencyKey,
        { unitId: b.unitId, identifiers: b.identifiers },
      )
      if (!paper.claimId) throw app.httpErrors.internalServerError('Submission receipt unavailable')
      return { code: 0 as const, data: { claimId: paper.claimId, status: paper.reviewStatus } }
    },
  )
}
