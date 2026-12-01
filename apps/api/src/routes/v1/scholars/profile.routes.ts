import {
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import { profileBody, profileParams, profileResponse } from './profile.schema'
import { basicProfile } from './profile.service'

const profileRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.setValidatorCompiler(TypeBoxValidatorCompiler)
  const schema = {
    tags: ['scholars-v1'],
    params: profileParams,
    response: { 200: profileResponse },
  }
  app.get('/:id/basic-profile', { schema }, async (req) =>
    basicProfile(app, req.params.id, req.user.userId),
  )
  app.patch(
    '/:id/basic-profile',
    { schema: { ...schema, body: profileBody }, bodyLimit: 512 * 1024 },
    async (req) => basicProfile(app, req.params.id, req.user.userId, req.body),
  )
}
export default profileRoutes
