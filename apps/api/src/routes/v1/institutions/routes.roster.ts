import {
  Type,
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import { Change, Filter, Impact, PolicySchema, RosterRow, result } from '../../../roster/schema'
import { listRoster, rosterChange, rosterScope, settings } from '../../../roster/service'
const params = Type.Object({ slug: Type.String() })
export const rosterRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.setValidatorCompiler(TypeBoxValidatorCompiler)
  app.get(
    '/:slug/roster/events',
    {
      schema: {
        params,
        response: {
          200: result(
            Type.Array(
              Type.Object({
                revision: Type.Integer(),
                kind: Type.String(),
                added: Type.Integer(),
                removed: Type.Integer(),
                at: Type.String(),
              }),
            ),
          ),
        },
      },
    },
    async (req) => {
      const id = await rosterScope(app, req.params.slug, req.user.userId)
      const data = await app.prisma.$queryRaw<
        Array<{ revision: number; kind: string; added: number; removed: number; at: string }>
      >`SELECT revision,change->'change'->>'kind' AS kind,(change->>'added')::int AS added,(change->>'removed')::int AS removed,to_char("createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at FROM institution_roster_events WHERE "institutionId"=${id}::uuid ORDER BY revision DESC LIMIT 20`
      return { code: 0 as const, data }
    },
  )
  app.get(
    '/:slug/roster',
    {
      schema: {
        params,
        querystring: Type.Object(
          {
            ...Filter.properties,
            page: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000 })),
          },
          { additionalProperties: false },
        ),
        response: {
          200: result(Type.Object({ items: Type.Array(RosterRow), total: Type.Integer() })),
        },
      },
    },
    async (req) => {
      const id = await rosterScope(app, req.params.slug, req.user.userId)
      return { code: 0 as const, data: await listRoster(app, id, req.query, req.query.page ?? 1) }
    },
  )
  app.get(
    '/:slug/roster/settings',
    {
      schema: {
        params,
        response: { 200: result(Type.Object({ revision: Type.Integer(), policy: PolicySchema })) },
      },
    },
    async (req) => ({
      code: 0 as const,
      data: await settings(app.prisma, await rosterScope(app, req.params.slug, req.user.userId)),
    }),
  )
  app.post(
    '/:slug/roster/preview',
    { schema: { params, body: Change, response: { 200: result(Impact) } } },
    async (req) => ({
      code: 0 as const,
      data: await rosterChange(
        app,
        await rosterScope(app, req.params.slug, req.user.userId),
        req.user.userId,
        req.body,
      ),
    }),
  )
  app.post(
    '/:slug/roster/apply',
    {
      schema: {
        params,
        body: Type.Object(
          { change: Change, token: Type.String({ pattern: '^[0-9a-f]{64}$' }) },
          { additionalProperties: false },
        ),
        response: { 200: result(Impact) },
      },
    },
    async (req) => ({
      code: 0 as const,
      data: await rosterChange(
        app,
        await rosterScope(app, req.params.slug, req.user.userId),
        req.user.userId,
        req.body.change,
        req.body.token,
      ),
    }),
  )
}
