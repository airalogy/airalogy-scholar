import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { canActOnTask } from '../authorization'
import { canReadReviewTask } from '../queries'
import { sendReviewMail, validMailbox, openPassword, mailEnvironment } from './smtp'

interface Claim {
  id: string
  leaseToken: string
}

export const claimMail = async (app: FastifyInstance, institutionId: string): Promise<Claim[]> => {
  const token = randomUUID()
  await app.prisma.review_mail_jobs.updateMany({
    where: {
      institutionId,
      status: 'sending',
      attempts: { gte: 4 },
      availableAt: { lte: new Date() },
    },
    data: { status: 'failed', leaseToken: null, finishedAt: new Date(), error: 'lease_expired' },
  })
  return app.prisma.$queryRaw<Claim[]>`
    WITH candidates AS (
      SELECT id FROM review_mail_jobs
      WHERE "institutionId"=${institutionId}::uuid AND status IN ('pending','sending')
        AND "availableAt" <= now() AND attempts < 4
      ORDER BY "availableAt" FOR UPDATE SKIP LOCKED LIMIT 4
    ) UPDATE review_mail_jobs j SET status='sending', "leaseToken"=${token}::uuid,
      "availableAt"=now()+interval '3 minutes', attempts=attempts+1
      FROM candidates c WHERE j.id=c.id RETURNING j.id,j."leaseToken"`
}

export const deliverMail = async (
  app: FastifyInstance,
  claim: Claim,
  send: typeof sendReviewMail = sendReviewMail,
): Promise<void> => {
  const db = app.prisma
  const where = { ...claim, status: 'sending' }
  const job = await db.review_mail_jobs.findFirst({
    where,
    include: {
      settings: true,
      event: {
        include: {
          task: {
            include: {
              step: {
                select: {
                  status: true,
                  institutionId: true,
                  review_case: { select: { status: true } },
                },
              },
            },
          },
        },
      },
    },
  })
  if (!job) return
  const finish = async (status: string, error: string | null = null): Promise<void> => {
    await db.review_mail_jobs.updateMany({
      where,
      data: { status, leaseToken: null, finishedAt: new Date(), error },
    })
  }
  const { institutionId, personId, kind, settings, event } = job
  const { task } = event
  const copy = kind === 'cc'
  const enabled = copy ? settings.copies : kind === 'task' ? settings.tasks : settings.reminders
  if (
    !settings.enabled ||
    !enabled ||
    task.step.institutionId !== institutionId ||
    (!copy &&
      (task.step.status !== 'pending' || task.step.review_case.status !== 'pending_review')) ||
    (await db.review_inbox_events.count({
      where: {
        taskId: task.id,
        sequence: { gt: event.sequence },
        eventType: { in: ['reassigned', 'completed', 'cancelled'] },
      },
    }))
  )
    return finish('skipped', 'superseded')
  const person = await db.institution_people.findFirst({
    where: { id: personId, institutionId },
    select: { user: { select: { id: true, email: true } } },
  })
  const user = person?.user
  if (!user || !validMailbox(user.email)) return finish('skipped', 'no_mailbox')
  const allowed = copy
    ? task.kind === 'cc' &&
      task.personId === personId &&
      (await canReadReviewTask(db, institutionId, user.id, task.id))
    : await canActOnTask(db, institutionId, user.id, task)
  if (!allowed) return finish('skipped', 'ineligible')
  if (
    !(await db.institution_review_mail.count({
      where: { institutionId, revision: settings.revision, enabled: true },
    }))
  )
    return finish('skipped', 'reconfigured')
  const env = mailEnvironment(app.config)
  if (!env.ready || !env.hosts.includes(settings.host)) return finish('failed', 'configuration')
  let password: string
  try {
    password = openPassword(app.config.REVIEW_SMTP_KEY, settings, settings.encryptedPassword)
  } catch {
    return finish('failed', 'configuration')
  }
  try {
    await send(app.config, settings, password, {
      to: user.email,
      kind,
      taskId: task.id,
      id: job.id,
    })
  } catch {
    if (job.attempts >= 4) return finish('failed', 'smtp')
    await db.review_mail_jobs.updateMany({
      where,
      data: {
        status: 'pending',
        error: 'smtp',
        leaseToken: null,
        availableAt: new Date(Date.now() + 60000 * 5 ** (job.attempts - 1)),
      },
    })
    return
  }
  await finish('sent')
}
