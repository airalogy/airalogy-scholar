import { Type } from 'typebox'
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import { resolveImportActor } from '../../../utils/integration-auth'
import { loadImportInstitution, assertImportAccess } from '../../v1/institutions/service.shared'
import { qualityIssues } from '../../../bibliography/quality'
import { SlugParams } from './schema'

const response = Type.Object({
  code: Type.Literal(0),
  data: Type.Object({
    checked: Type.Integer(),
    next: Type.Union([Type.Null(), Type.String({ format: 'uuid' })]),
    items: Type.Array(
      Type.Object({
        id: Type.String(),
        title: Type.String(),
        doi: Type.Union([Type.String(), Type.Null()]),
        fields: Type.Array(Type.String()),
        conflict: Type.Boolean(),
      }),
    ),
  }),
})

// Read the scoped, approved catalogue in bounded chunks. Never call an external
// service or change an approval when auditing existing records.
export const qualityRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  fastify.get(
    '/:slug/publication-quality',
    {
      schema: {
        tags: ['bibliography-imports-v2'],
        params: SlugParams,
        querystring: Type.Object({
          after: Type.Optional(Type.String({ format: 'uuid' })),
        }),
        response: { 200: response },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store')
      const institution = await loadImportInstitution(fastify, request.params.slug)
      const actor = resolveImportActor(request)
      if (actor.type === 'integration') throw fastify.httpErrors.forbidden()
      await assertImportAccess(
        fastify,
        { actor, sourceIp: request.ip, userAgent: request.headers['user-agent'] ?? null },
        institution.id,
        'papers:import',
      )
      const rows = await fastify.prisma.papers.findMany({
        where: {
          claims: { some: { institutionId: institution.id, review_case: { status: 'approved' } } },
          ...(request.query.after && { id: { gt: request.query.after } }),
        },
        orderBy: { id: 'asc' },
        take: 201,
        select: {
          id: true,
          title: true,
          doi: true,
          publish_year: true,
          journal_id: true,
          journal_name: true,
          conference_name: true,
          preprint_platform: true,
          paper_type: true,
          document_type: true,
          authors_complete: true,
          author_links: {
            select: { order: true, order_verified: true, display_name: true },
            orderBy: { order: 'asc' },
          },
        },
      })
      const page = rows.slice(0, 200)
      const items = page.flatMap((row) => {
        const issues = qualityIssues({ title: row.title, identifiers: [], paper_id: row.id }, row)
        return issues.length
          ? [
              {
                id: row.id,
                title: row.title,
                doi: row.doi,
                fields: [...new Set(issues.map((i) => i.field))],
                conflict: issues.some((i) => i.code === 'quality_conflict'),
              },
            ]
          : []
      })
      return {
        code: 0 as const,
        data: {
          checked: page.length,
          next: rows.length > page.length ? page.at(-1)!.id : null,
          items,
        },
      }
    },
  )
}
