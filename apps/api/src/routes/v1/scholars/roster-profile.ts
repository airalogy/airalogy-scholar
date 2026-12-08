import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import { resolveScholarScopeInstitutionId } from '../../scholars/filters'
import { Badge } from './schema.directory'
import { uuid, result } from '../../../roster/schema'
export const directoryViewer = async (
  app: FastifyInstance,
  req: FastifyRequest,
): Promise<boolean> => {
  if (!req.user?.userId && req.headers.authorization) await app.authenticate(req)
  return Boolean(req.user?.userId && req.user.token_type !== 'integration')
}
export const rosterProfileRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/directory/people/:id',
    {
      config: { publicRoute: true, publicContentRoute: true },
      schema: {
        params: Type.Object({ id: uuid }),
        querystring: Type.Object({
          page: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000 })),
        }),
        response: {
          200: result(
            Type.Object({
              name: Type.String(),
              labels: Type.Array(Badge),
              total: Type.Integer(),
              papers: Type.Array(Type.Object({ id: uuid, title: Type.String() })),
            }),
          ),
        },
      },
    },
    async (req, reply) => {
      reply.header('Cache-Control', 'private, no-store')
      const authenticated = await directoryViewer(app, req)
      const id = await resolveScholarScopeInstitutionId(app)
      const [row] = await app.prisma.$queryRaw<
        Array<{
          name: string
          labels: Array<{ key: string; zh: string; en: string }>
          total: number
          papers: Array<{ id: string; title: string }>
        }>
      >`
 SELECT r.name,r.labels,r.works AS total,coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.title,t.id) FROM
 (SELECT p.id,p.title FROM roster_approved_works w JOIN papers p ON p.id=w."paperId" WHERE w."institutionId"=r."institutionId" AND w."personId"=r.id ORDER BY p.title,p.id LIMIT 25 OFFSET ${((req.query.page ?? 1) - 1) * 25}) t),'[]') AS papers
 FROM roster_display r WHERE r."institutionId"=${id}::uuid AND r.id=${req.params.id}::uuid AND r."scholarId" IS NULL AND r.listed AND (coalesce(r.policy->>'audience','site')='site' OR ${authenticated})`
      if (!row) throw app.httpErrors.notFound()
      return { code: 0 as const, data: row }
    },
  )
}
