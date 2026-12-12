import type { FastifyInstance, FastifyReply } from 'fastify'
import { lockMutationScope } from '../utils/advisory-lock'
import { decideAccess, readPolicy, type Usage } from './policy'
import { getConfiguredInstitution } from '../utils/institution-scope'

interface RequestInfo {
  ossFileId: string
  userId: string
  paperId: string | null
  institutionId: string | null
  accessType: 'preview' | 'download'
  requestId: string
  ipAddress: string | null
  userAgent: string | null
  thesis: boolean
}

export const reserveAccess = async (
  app: FastifyInstance,
  reply: FastifyReply,
  input: RequestInfo,
): Promise<string> => {
  const { userId, ossFileId } = input
  const institutionId = input.institutionId ?? (await getConfiguredInstitution(app)).id
  const reservation = await app.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'download', userId)
    const now = new Date()
    const minute = new Date(+now - 60000)
    const ten = new Date(+now - 600000)
    const day = new Date(+now - 86400000)
    const { settings } = await readPolicy(tx, institutionId)
    const override = await tx.resource_access_actions.findFirst({
      where: { institutionId, targetId: userId },
      orderBy: { id: 'desc' },
    })
    const [stats] = await tx.$queryRaw<Usage[]>`
     SELECT
       count(*) FILTER (WHERE outcome IN ('served','processing','legacy','failed') AND at_time>=${minute})::int AS "requests1",
       count(*) FILTER (WHERE outcome='processing' AND at_time>=${ten})::int AS parallel,
       count(*) FILTER (WHERE ok AND access_type='download' AND at_time>=${ten})::int AS "downloads10",
       count(*) FILTER (WHERE ok AND access_type='download')::int AS "downloads24",
       count(DISTINCT file_id) FILTER (WHERE ok AND at_time>=${ten})::int AS "unique10",
       count(DISTINCT file_id) FILTER (WHERE ok)::int AS "unique24",
       count(DISTINCT file_id) FILTER (WHERE ok AND prefix='scholar/theses')::int AS "theses24",
       coalesce(bool_or(ok AND file_id=${ossFileId}::uuid AND at_time>=${ten}),false) AS "seen10",
       coalesce(bool_or(ok AND file_id=${ossFileId}::uuid),false) AS "seen24",
       max("cooldownUntil") FILTER (WHERE at_time>${override?.createdAt ?? day}) AS cooling,
       count(*) FILTER (WHERE outcome='blocked' AND at_time>=${ten})::int AS strikes
     FROM (
       SELECT a."createdAt" AS at_time, a."ossFileId" AS file_id, f.prefix, a.access_type, a."cooldownUntil", a.outcome,
         (a.outcome IN ('served','legacy') OR (a.outcome='processing' AND a."createdAt">=${ten})) AS ok
       FROM file_access_audits a JOIN oss_files f ON f.id=a."ossFileId"
       WHERE a."userId"=${userId}::uuid AND a."institutionId"=${institutionId}::uuid AND a."createdAt">=${day}
     ) r`
    if (!stats) throw new Error('Missing access aggregate')
    const decision = decideAccess(
      settings,
      stats,
      input.accessType,
      input.thesis,
      override ?? null,
      now,
    )
    const row = await tx.file_access_audits.create({
      data: {
        institutionId,
        userId,
        ossFileId,
        paperId: input.paperId,
        access_type: input.accessType,
        request_id: input.requestId,
        ip_address: input.ipAddress,
        user_agent: input.userAgent,
        createdAt: now,
        outcome: decision.blocked ? 'blocked' : 'processing',
        signal: decision.signal,
        cooldownUntil:
          decision.blocked && !['hold', 'cooling'].includes(decision.signal ?? '')
            ? decision.until
            : null,
        purgeAfter: settings.retention ? new Date(+now + settings.retention * 86400000) : null,
      },
    })
    return {
      id: row.id,
      decision,
      alert: settings.alerts && decision.blocked && stats.strikes === 0,
    }
  })
  const { id, decision } = reservation
  if (reservation.alert)
    app.log.warn(
      { auditId: id, institutionId, signal: decision.signal },
      'Full-text access limited',
    )
  if (decision.blocked) {
    const retry = decision.until
      ? Math.max(1, Math.ceil((+decision.until - Date.now()) / 1000))
      : decision.signal === 'parallel'
        ? 5
        : 60
    reply.header('Retry-After', String(retry)).header('Cache-Control', 'private, no-store')
    throw app.httpErrors.tooManyRequests(
      'Full-text access temporarily limited. Retry later or contact the library.',
    )
  }
  return id
}
