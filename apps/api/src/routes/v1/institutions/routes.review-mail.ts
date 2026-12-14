import { randomUUID } from 'node:crypto'
import { Type } from 'typebox'
import {
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import type { Prisma } from '../../../../prisma/generated/client'
import { assertPermissionManager } from '../../../administrators/access'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { lockMutationScope } from '../../../utils/advisory-lock'
import {
  validMailbox,
  mailEnvironment,
  openPassword,
  sealPassword,
  sendReviewMail,
} from '../../../review/mail/smtp'

const params = Type.Object({ slug: Type.String() })
const base = '/:slug/review-mail'
const revision = Type.Union([Type.String({ format: 'uuid' }), Type.Null()])
const mutation = { 200: Type.Object({ code: Type.Literal(0), data: Type.Null() }) }
const options = { tasks: Type.Boolean(), copies: Type.Boolean(), reminders: Type.Boolean() }
const account = {
  host: Type.String({ minLength: 1, maxLength: 253 }),
  port: Type.Union([Type.Literal(465), Type.Literal(587)]),
  username: Type.String({ minLength: 1, maxLength: 254, pattern: '^[^\\x00-\\x1f\\x7f]+$' }),
  sender: Type.String({ maxLength: 254 }),
}

export const reviewMailRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  fastify.setValidatorCompiler(TypeBoxValidatorCompiler)
  const admin = async (slug: string, userId: string): Promise<string> => {
    const institution = await getConfiguredInstitution(fastify)
    if (slug !== institution.slug) throw fastify.httpErrors.notFound('Institution not found')
    // Non-privileged management scope: owners, institution admins and platform admins.
    await assertPermissionManager(fastify, fastify.prisma, institution.id, userId, ['member'])
    return institution.id
  }
  const current = async (
    tx: Prisma.TransactionClient,
    institutionId: string,
    expected: string | null,
  ) => {
    const row = await tx.institution_review_mail.findUnique({ where: { institutionId } })
    if ((row?.revision ?? null) !== expected)
      throw fastify.httpErrors.conflict('Reload mail settings')
    return row
  }
  const save = async (
    institutionId: string,
    actorUserId: string,
    expected: string | null,
    action: string,
    write: (tx: Prisma.TransactionClient) => Promise<void>,
  ) => {
    await fastify.prisma.$transaction(async (tx) => {
      await lockMutationScope(tx, 'institution', institutionId)
      await assertPermissionManager(fastify, tx, institutionId, actorUserId, ['member'])
      await current(tx, institutionId, expected)
      await write(tx)
      await tx.institution_identity_events.create({
        data: { actorUserId, institutionId, action, notes: 'Review mail settings' },
      })
    })
    return { code: 0 as const, data: null }
  }
  fastify.get(
    base,
    {
      schema: {
        params,
        response: {
          200: Type.Object({
            code: Type.Literal(0),
            data: Type.Object({
              ready: Type.Boolean(),
              hosts: Type.Array(Type.String()),
              usable: Type.Boolean(),
              settings: Type.Union([
                Type.Null(),
                Type.Object({
                  ...account,
                  ...options,
                  enabled: Type.Boolean(),
                  revision,
                  testedAt: Type.String(),
                }),
              ]),
              counts: Type.Record(Type.String(), Type.Integer()),
            }),
          }),
        },
      },
    },
    async (req, reply) => {
      const institutionId = await admin(req.params.slug, req.user.userId)
      const { ready, hosts } = mailEnvironment(fastify.config)
      const row = await fastify.prisma.institution_review_mail.findUnique({
        where: { institutionId },
      })
      let usable = false
      if (row && ready && hosts.includes(row.host)) {
        try {
          usable = !!openPassword(fastify.config.REVIEW_SMTP_KEY, row, row.encryptedPassword)
        } catch {
          usable = false
        }
      }
      const totals = await fastify.prisma.review_mail_jobs.groupBy({
        by: ['status'],
        where: { institutionId },
        _count: true,
      })
      reply.header('Cache-Control', 'no-store')
      return {
        code: 0 as const,
        data: {
          ready,
          hosts,
          usable,
          settings: row
            ? {
                host: row.host,
                port: row.port as 465 | 587,
                username: row.username,
                sender: row.sender,
                enabled: row.enabled,
                revision: row.revision,
                testedAt: row.testedAt.toISOString(),
                tasks: row.tasks,
                copies: row.copies,
                reminders: row.reminders,
              }
            : null,
          counts: Object.fromEntries(totals.map((entry) => [entry.status, entry._count])),
        },
      }
    },
  )
  fastify.post(
    base + '/test',
    {
      config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
      schema: {
        params,
        body: Type.Object({ ...account, revision, password: Type.String({ maxLength: 1024 }) }),
        response: mutation,
      },
    },
    async (req) => {
      const institutionId = await admin(req.params.slug, req.user.userId)
      const { ready, hosts } = mailEnvironment(fastify.config)
      const { host, port, sender, username, password, revision: expected } = req.body
      const previous = await current(fastify.prisma, institutionId, expected)
      const user = await fastify.prisma.users.findUniqueOrThrow({
        where: { id: req.user.userId },
        select: { email: true },
      })
      if (
        !ready ||
        !hosts.includes(host) ||
        !validMailbox(sender) ||
        !validMailbox(user.email) ||
        !username.trim()
      )
        throw fastify.httpErrors.badRequest('Check approved SMTP host and mailboxes')
      const profile = { institutionId, host, port, sender, username }
      const key = fastify.config.REVIEW_SMTP_KEY
      let secret = password
      if (!secret && previous) {
        try {
          secret = openPassword(key, profile, previous.encryptedPassword)
        } catch {
          throw fastify.httpErrors.badRequest('Re-enter the SMTP password')
        }
      }
      if (!secret) throw fastify.httpErrors.badRequest('SMTP password required')
      try {
        await sendReviewMail(fastify.config, profile, secret, { kind: 'test', to: user.email })
      } catch {
        throw fastify.httpErrors.unprocessableEntity('SMTP test failed')
      }
      const tested = {
        ...profile,
        encryptedPassword: sealPassword(key, profile, secret),
        enabled: false,
        testedAt: new Date(),
        revision: randomUUID(),
      }
      return save(institutionId, req.user.userId, expected, 'review_mail_tested', async (tx) => {
        await tx.institution_review_mail.upsert({
          where: { institutionId },
          create: tested,
          update: tested,
        })
        await tx.review_mail_jobs.updateMany({
          where: { institutionId, status: 'pending' },
          data: { status: 'skipped', error: 'reconfigured', finishedAt: new Date() },
        })
      })
    },
  )
  fastify.post(
    base + '/settings',
    {
      schema: {
        params,
        body: Type.Object({
          revision: Type.String({ format: 'uuid' }),
          enabled: Type.Boolean(),
          ...options,
        }),
        response: mutation,
      },
    },
    async (req) => {
      const institutionId = await admin(req.params.slug, req.user.userId)
      const { revision: expected, enabled, tasks, copies, reminders } = req.body
      return save(
        institutionId,
        req.user.userId,
        expected,
        enabled ? 'review_mail_enabled' : 'review_mail_disabled',
        async (tx) => {
          const { ready, hosts } = mailEnvironment(fastify.config)
          const row = await tx.institution_review_mail.findUniqueOrThrow({
            where: { institutionId },
          })
          if (enabled) {
            if (!ready || !hosts.includes(row.host) || !(tasks || copies || reminders))
              throw fastify.httpErrors.badRequest('Review mail unavailable')
            try {
              openPassword(fastify.config.REVIEW_SMTP_KEY, row, row.encryptedPassword)
            } catch {
              throw fastify.httpErrors.conflict('Re-test SMTP settings')
            }
          }
          await tx.institution_review_mail.update({
            where: { institutionId },
            data: { revision: randomUUID(), enabled, tasks, copies, reminders },
          })
          const disabled = [
            ...(!tasks ? ['task'] : []),
            ...(!copies ? ['cc'] : []),
            ...(!reminders ? ['reminder'] : []),
          ]
          await tx.review_mail_jobs.updateMany({
            where: {
              institutionId,
              status: 'pending',
              ...(enabled ? { kind: { in: disabled } } : {}),
            },
            data: { status: 'skipped', error: 'disabled', finishedAt: new Date() },
          })
        },
      )
    },
  )
  fastify.post(
    base + '/clear',
    {
      schema: {
        params,
        body: Type.Object({ revision: Type.String({ format: 'uuid' }) }),
        response: mutation,
      },
    },
    async (req) => {
      const institutionId = await admin(req.params.slug, req.user.userId)
      return save(
        institutionId,
        req.user.userId,
        req.body.revision,
        'review_mail_cleared',
        async (tx) => {
          await tx.institution_review_mail.delete({ where: { institutionId } })
        },
      )
    },
  )
}
