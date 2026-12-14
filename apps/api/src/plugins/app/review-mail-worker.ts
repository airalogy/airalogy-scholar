import fp from 'fastify-plugin'
import { claimMail, deliverMail } from '../../review/mail/delivery'
import { mailEnvironment } from '../../review/mail/smtp'
import { getConfiguredInstitution } from '../../utils/institution-scope'

export default fp(async (app) => {
  if (!mailEnvironment(app.config).ready) return
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  let active: Promise<void> | undefined
  const poll = async (): Promise<void> => {
    try {
      const { id } = await getConfiguredInstitution(app)
      const claims = await claimMail(app, id)
      const results = await Promise.allSettled(claims.map((claim) => deliverMail(app, claim)))
      if (results.some((item) => item.status === 'rejected'))
        app.log.warn('Review mail delivery deferred')
    } catch {
      app.log.error('Review mail queue unavailable')
    } finally {
      if (!stopped)
        timer = setTimeout(() => {
          active = poll()
        }, 10000).unref()
    }
  }
  app.addHook('onListen', async () => {
    active = poll()
  })
  app.addHook('onClose', async () => {
    stopped = true
    clearTimeout(timer)
    await active
  })
})
