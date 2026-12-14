import { Type } from 'typebox'
import {
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { requireIdentityAdmin } from '../../../identity/service'
import { assertImportActorAccess, resolveImportActor } from '../../../utils/integration-auth'
import { lockMutationScope } from '../../../utils/advisory-lock'
import {
  Policy,
  Offer,
  ExternalOffer,
  Decision,
  IdRevision,
  result,
  note,
  uuid,
} from '../../../output-claims/contract'
import { Assist, assist, assistedMaterials } from '../../../output-claims/assistance'
import { delegatedUnits } from '../../../output-claims/delegation'
import { ledger } from '../../../output-claims/ledger'
import { decide } from '../../../output-claims/decisions'
import {
  readPolicy,
  readPolicyForAdmin,
  policySave,
  offer,
  activePerson,
} from '../../../output-claims/service'
import {
  settingsResponse,
  itemsResponse,
  materialsResponse,
} from '../../../output-claims/responses'
import { catalogue } from '../../../output-claims/catalogue'
import { listOutputs, lookup } from '../../../output-claims/read'
const root = '/:slug/output-claims'
const params = Type.Object({ slug: Type.String() })

export const outputRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.setValidatorCompiler(TypeBoxValidatorCompiler)
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
  })
  const institution = async (slug: string) => {
    const i = await getConfiguredInstitution(app)
    if (i.slug !== slug) throw app.httpErrors.notFound()
    return i.id
  }
  app.get(
    root + '/catalogue/status',
    {
      config: { publicRoute: true, publicContentRoute: true },
      schema: { params, response: { 200: result(Type.Object({ enabled: Type.Boolean() })) } },
    },
    async (req) => {
      const { policy } = await readPolicy(app.prisma, await institution(req.params.slug))
      return { code: 0 as const, data: { enabled: policy.enabled && policy.site === true } }
    },
  )
  app.get(
    root + '/catalogue',
    {
      config: { publicRoute: true, publicContentRoute: true },
      schema: {
        params,
        querystring: Type.Object({
          offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000000 })),
        }),
        response: {
          200: result(
            Type.Object({
              enabled: Type.Boolean(),
              next: Type.Union([Type.Integer(), Type.Null()]),
              items: Type.Array(
                Type.Object({
                  id: uuid,
                  title: Type.String(),
                  doi: Type.Union([Type.String(), Type.Null()]),
                  status: Type.String(),
                }),
              ),
            }),
          ),
        },
      },
    },
    async (req, reply) => {
      reply.header('Cache-Control', 'private, no-store')
      return {
        code: 0 as const,
        data: await catalogue(app, await institution(req.params.slug), true, req.query.offset ?? 0),
      }
    },
  )
  app.get(root + '/policy', { schema: { params, response: settingsResponse } }, async (req) => ({
    code: 0 as const,
    data: await readPolicyForAdmin(
      app.prisma,
      (await requireIdentityAdmin(app, req.params.slug, req.user.userId)).institutionId,
    ),
  }))
  app.post(
    root + '/policy',
    {
      schema: {
        params,
        body: Type.Object(
          { policy: Policy, revision: Type.Integer({ minimum: 0 }), notes: note },
          { additionalProperties: false },
        ),
        response: settingsResponse,
      },
    },
    async (req) => ({
      code: 0 as const,
      data: await policySave(
        app,
        await institution(req.params.slug),
        req.user.userId,
        req.body.revision,
        req.body.policy,
        req.body.notes,
      ),
    }),
  )
  app.get(
    root,
    {
      schema: {
        params,
        querystring: Type.Object({
          scope: Type.Union([
            Type.Literal('mine'),
            Type.Literal('queue'),
            Type.Literal('lab'),
            Type.Literal('unit'),
            Type.Literal('manage'),
            Type.Literal('corrections'),
            Type.Literal('campus'),
          ]),
          offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000000 })),
        }),
        response: itemsResponse,
      },
    },
    async (req) => ({
      code: 0 as const,
      data: await listOutputs(
        app,
        await institution(req.params.slug),
        req.user.userId,
        req.query.scope,
        req.query.offset ?? 0,
      ),
    }),
  )
  app.get(
    root + '/materials',
    {
      schema: {
        params,
        querystring: Type.Object({
          q: Type.String({ minLength: 1, maxLength: 160 }),
          mode: Type.Union([Type.Literal('admin'), Type.Literal('own')]),
        }),
        response: materialsResponse,
      },
    },
    async (req) => ({
      code: 0 as const,
      data: await lookup(
        app,
        await institution(req.params.slug),
        req.user.userId,
        req.query.mode === 'admin',
        req.query.q,
      ),
    }),
  )
  app.post(
    root + '/suggest',
    {
      config: { allowIntegrationAuth: true, integrationScopes: ['claims:suggest'] },
      schema: {
        params,
        body: Type.Union([Offer, ExternalOffer]),
        response: { 200: result(IdRevision) },
      },
    },
    async (req) => {
      const inst = await institution(req.params.slug),
        actor = resolveImportActor(req)
      if (actor.type === 'integration')
        await assertImportActorAccess(app, actor, inst, 'claims:suggest')
      return {
        code: 0 as const,
        data: await offer(
          app,
          inst,
          actor.credentialId ?? actor.userId,
          req.body,
          actor.type === 'integration' ? 'adapter' : 'staff',
        ),
      }
    },
  )
  app.get(
    root + '/inbox-summary',
    {
      schema: {
        params,
        response: {
          200: result(Type.Object({ invited: Type.Integer(), verified: Type.Integer() })),
        },
      },
    },
    async (req) => {
      const inst = await institution(req.params.slug),
        p = await app.prisma.institution_people.findUnique({
          where: { institutionId_userId: { institutionId: inst, userId: req.user.userId } },
        })
      if (!p || !(await activePerson(app.prisma, inst, p.id)))
        return { code: 0 as const, data: { invited: 0, verified: 0 } }
      const grouped = await app.prisma.institution_output_candidates.groupBy({
        by: ['status'],
        where: {
          institutionId: inst,
          personId: p.id,
          status: { in: ['offered', 'unit_verified'] },
          OR: [{ correction: null }, { correction: 'upheld' }],
        },
        _count: true,
      })
      return {
        code: 0 as const,
        data: {
          invited: grouped.find((r) => r.status === 'offered')?._count ?? 0,
          verified: grouped.find((r) => r.status === 'unit_verified')?._count ?? 0,
        },
      }
    },
  )
  app.get(
    root + '/delegation',
    {
      schema: {
        params,
        response: {
          200: result(
            Type.Array(Type.Object({ id: uuid, name: Type.String(), verify: Type.Boolean() })),
          ),
        },
      },
    },
    async (req) => {
      const inst = await institution(req.params.slug)
      return {
        code: 0 as const,
        data: await delegatedUnits(
          app.prisma,
          inst,
          req.user.userId,
          (await readPolicy(app.prisma, inst)).policy,
        ),
      }
    },
  )
  app.get(
    root + '/unit-materials',
    {
      schema: {
        params,
        querystring: Type.Object({
          nodeId: uuid,
          q: Type.String({ minLength: 1, maxLength: 160 }),
        }),
        response: materialsResponse,
      },
    },
    async (req) => ({
      code: 0 as const,
      data: await assistedMaterials(
        app,
        await institution(req.params.slug),
        req.user.userId,
        req.query.nodeId,
        req.query.q,
      ),
    }),
  )
  app.get(
    root + '/unit-ledger',
    {
      schema: {
        params,
        querystring: Type.Object({
          nodeId: Type.Optional(uuid),
          offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000000 })),
        }),
        response: {
          200: result(
            Type.Object({
              items: Type.Array(
                Type.Object({
                  id: uuid,
                  title: Type.String(),
                  doi: Type.Union([Type.Null(), Type.String()]),
                }),
              ),
              total: Type.Integer(),
              next: Type.Union([Type.Integer(), Type.Null()]),
            }),
          ),
        },
      },
    },
    async (req) => ({
      code: 0 as const,
      data: await ledger(
        app,
        await institution(req.params.slug),
        req.user.userId,
        req.query.nodeId,
        req.query.offset ?? 0,
      ),
    }),
  )
  app.post(
    root + '/assist',
    { schema: { params, body: Assist, response: { 200: result(IdRevision) } } },
    async (req) => ({
      code: 0 as const,
      data: await assist(app, await institution(req.params.slug), req.user.userId, req.body),
    }),
  )
  app.post(
    root + '/self',
    {
      schema: {
        params,
        body: Type.Object({ claimId: uuid, authorId: uuid, notes: note }),
        response: { 200: result(IdRevision) },
      },
    },
    async (req) => {
      const inst = await institution(req.params.slug),
        p = await app.prisma.institution_people.findUnique({
          where: { institutionId_userId: { institutionId: inst, userId: req.user.userId } },
        })
      if (!p) throw app.httpErrors.forbidden()
      return {
        code: 0 as const,
        data: await offer(app, inst, req.user.userId, { ...req.body, personId: p.id }, 'self'),
      }
    },
  )
  app.post(
    root + '/decisions',
    {
      schema: {
        params,
        body: Type.Object({
          items: Type.Array(
            Type.Object({ id: uuid, ...Decision.properties }, { additionalProperties: false }),
            { minItems: 1, maxItems: 50 },
          ),
        }),
        response: { 200: result(Type.Array(IdRevision)) },
      },
    },
    async (req) => {
      const inst = await institution(req.params.slug),
        items = req.body.items
      if (items.length > 1 && items.some((i) => i.action !== 'approve'))
        throw app.httpErrors.badRequest('Batch verification accepts approvals only')
      if (new Set(items.map((i) => i.id)).size !== items.length)
        throw app.httpErrors.badRequest('Duplicate candidate')
      const changes = await app.prisma.$transaction(
        async (tx) => {
          const refs = await tx.institution_output_candidates.findMany({
            where: { id: { in: items.map((i) => i.id) }, institutionId: inst },
            select: { claimId: true },
          })
          if (refs.length !== items.length) throw app.httpErrors.notFound()
          for (const id of [...new Set(refs.map((r) => r.claimId))].sort())
            await lockMutationScope(tx, 'paper-claim', id)
          const out = []
          for (const item of items)
            out.push(await decide(app, tx, inst, req.user.userId, item.id, item))
          return out
        },
        { timeout: 30000 },
      )
      return { code: 0 as const, data: changes }
    },
  )
}
