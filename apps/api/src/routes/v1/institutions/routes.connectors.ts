import { Type } from 'typebox'
import {
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import { getInstitutionAccessById } from '../../../utils/permissions'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import {
  reportSchema,
  listSchema,
  ack,
  controlRequest,
} from '../../../integrations/connectors/schema'
import { manageChecks, takeHealthCheck } from '../../../integrations/connectors/control'
import { listConnectors, saveReport } from '../../../integrations/connectors/service'

export const connectorRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.setValidatorCompiler(TypeBoxValidatorCompiler)
  const slug = Type.String({ minLength: 1, maxLength: 128 })
  app.get(
    '/:slug/connectors',
    { schema: { params: Type.Object({ slug }), response: { 200: listSchema } } },
    async (req) => {
      const inst = await getConfiguredInstitution(app)
      if (req.params.slug !== inst.slug) throw app.httpErrors.notFound('Institution not found')
      const access = await getInstitutionAccessById(app, req.user.userId, inst.id)
      if (
        access.platform_role !== 'platform_admin' &&
        access.institution_role !== 'owner' &&
        access.institution_role !== 'admin'
      )
        throw app.httpErrors.forbidden('Institution administrator access required')
      return listConnectors(
        app,
        inst.id,
        access.platform_role === 'platform_admin' || access.institution_role === 'owner',
      )
    },
  )
  app.post(
    '/:slug/connectors/:id/control',
    {
      schema: {
        params: Type.Object({ slug, id: Type.String({ format: 'uuid' }) }),
        body: controlRequest,
        response: { 200: ack },
      },
    },
    async (req) => {
      const inst = await getConfiguredInstitution(app)
      if (req.params.slug !== inst.slug) throw app.httpErrors.notFound('Institution not found')
      await manageChecks(app, inst.id, req.user.userId, req.params.id, req.body)
      return { code: 0 as const }
    },
  )
  app.post(
    '/:slug/connectors/:clientId/due',
    {
      config: {
        allowIntegrationAuth: true,
        integrationScopes: ['integrations:report'],
        rateLimit: { max: 12, timeWindow: '1 minute' },
      },
      schema: {
        params: Type.Object({ slug, clientId: Type.String({ minLength: 1, maxLength: 64 }) }),
        response: {
          200: Type.Object({ code: Type.Literal(0), data: Type.Object({ check: Type.Boolean() }) }),
        },
      },
    },
    async (req) => {
      const inst = await getConfiguredInstitution(app),
        actor = req.user
      if (
        actor.token_type !== 'integration' ||
        !actor.credentialId ||
        actor.institutionId !== inst.id ||
        req.params.slug !== inst.slug
      )
        throw app.httpErrors.forbidden('Institution reporting credential required')
      return {
        code: 0 as const,
        data: {
          check: await takeHealthCheck(app, inst.id, actor.credentialId, req.params.clientId),
        },
      }
    },
  )
  app.put(
    '/:slug/connectors/:clientId/report',
    {
      bodyLimit: 16384,
      config: {
        allowIntegrationAuth: true,
        integrationScopes: ['integrations:report'],
        rateLimit: { max: 30, timeWindow: '1 minute' },
      },
      schema: {
        params: Type.Object({ slug, clientId: Type.String({ minLength: 1, maxLength: 64 }) }),
        body: reportSchema,
        response: { 200: ack },
      },
    },
    async (req) => {
      const inst = await getConfiguredInstitution(app)
      const actor = req.user
      if (
        actor.token_type !== 'integration' ||
        !actor.credentialId ||
        actor.institutionId !== inst.id ||
        req.params.slug !== inst.slug
      )
        throw app.httpErrors.forbidden('Institution reporting credential required')
      await saveReport(app, inst.id, actor.credentialId, req.params.clientId, req.body)
      return { code: 0 as const }
    },
  )
}
