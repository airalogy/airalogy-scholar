import fp from 'fastify-plugin'
import type { FastifyInstance } from 'fastify'
import { getConfiguredInstitution } from '../../utils/institution-scope'

// Only newly written events with an explicit expiry are eligible. The permanent
// policy and intervention ledger is intentionally outside this retention rule.
export const purgeExpired = async (app: FastifyInstance): Promise<number> => {
  const { id } = await getConfiguredInstitution(app)
  return app.prisma.$executeRaw`
    DELETE FROM file_access_audits WHERE id IN (
      SELECT id FROM file_access_audits WHERE "institutionId"=${id}::uuid
        AND "purgeAfter" IS NOT NULL AND "purgeAfter"<=now()
      ORDER BY "purgeAfter" LIMIT 2000 FOR UPDATE SKIP LOCKED
    )`
}
export default fp(
  async (app) => {
    let timer: NodeJS.Timeout | undefined
    let running = false
    app.addHook('onListen', async () => {
      timer = setInterval(async () => {
        if (running) return
        running = true
        try {
          await purgeExpired(app)
        } catch (err) {
          app.log.error({ err }, 'Expired access audit cleanup failed')
        } finally {
          running = false
        }
      }, 300000)
      timer.unref()
    })
    app.addHook('onClose', async () => {
      clearInterval(timer)
    })
  },
  { name: 'resource-access-retention' },
)
