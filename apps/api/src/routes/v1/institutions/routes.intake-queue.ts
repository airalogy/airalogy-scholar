import { requireStoredQuality } from '../../../bibliography/quality'
import { Type } from 'typebox'
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import type { Prisma } from '../../../../prisma/generated/client'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { assertCanEditInstitution } from '../../../utils/permissions'
import { assertPermissionManager } from '../../../administrators/access'
import {
  importedThesisStatuses,
  recordState,
  RecordStateSchema,
} from '../../../review/record-state'
import { requiresReview } from '../../../review/intake'
import { lockMutationScope } from '../../../utils/advisory-lock'
import { submitReviewCase } from '../../../review/service'

const uuid = Type.String({ format: 'uuid' })
const record = Type.Object({
  caseId: uuid,
  versionId: uuid,
  subjectId: uuid,
  kind: Type.String(),
  title: Type.String(),
  source: Type.String(),
  collected: Type.Boolean(),
  state: RecordStateSchema,
  issue: Type.Union([Type.Null(), Type.String()]),
  reference: Type.Union([Type.Null(), Type.String()]),
})
const scope = (institutionId: string): Prisma.content_review_casesWhereInput => ({
  institutionId,
  currentVersionId: { not: null },
  OR: [
    {
      content_type: 'paper',
      status: 'not_submitted',
      intakePolicyId: { not: null },
      paper_claim: { isNot: null },
    },
    {
      content_type: 'degree_thesis',
      status: { in: importedThesisStatuses },
      degree_thesis: { is: { importCredentialId: { not: null }, publishedVersionId: null } },
    },
  ],
})

export const intakeQueueRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/intake/queue',
    {
      schema: {
        querystring: Type.Object({
          filter: Type.Union([
            Type.Literal('all'),
            Type.Literal('issues'),
            Type.Literal('collected'),
            Type.Literal('unverified'),
            Type.Literal('draft'),
          ]),
          offset: Type.Integer({ minimum: 0, maximum: 10000000 }),
        }),
        response: {
          200: Type.Object({
            code: Type.Literal(0),
            data: Type.Object({ items: Type.Array(record), total: Type.Integer() }),
          }),
        },
      },
    },
    async (req) => {
      const { id } = await getConfiguredInstitution(app)
      await assertCanEditInstitution(app, req.user.userId, id)
      const { filter, offset } = req.query
      const where: Prisma.content_review_casesWhereInput = {
        ...scope(id),
        ...(filter === 'issues'
          ? { AND: [{ OR: [{ intakeIssue: { not: null } }, { status: 'changes_requested' }] }] }
          : filter === 'collected'
            ? { collectedAt: { not: null } }
            : filter === 'unverified' || filter === 'draft'
              ? { status: 'not_submitted', collectedAt: null, intakeIssue: null }
              : {}),
      }
      const [total, rows] = await app.prisma.$transaction(
        [
          app.prisma.content_review_cases.count({ where }),
          app.prisma.content_review_cases.findMany({
            where,
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            skip: offset,
            take: 20,
            include: {
              intakePolicy: { select: { credential: { select: { name: true } } } },
              paper_claim: { select: { paper: { select: { title: true, doi: true } } } },
              degree_thesis: {
                select: { record_code: true, current_version: { select: { title: true } } },
              },
              actions: {
                where: { action: 'draft_imported' },
                select: { actorName: true },
                take: 1,
              },
            },
          }),
        ],
        { isolationLevel: 'RepeatableRead' },
      )
      const items = rows.map((row) => ({
        caseId: row.id,
        versionId: row.currentVersionId!,
        subjectId: row.subjectId,
        kind: row.content_type,
        title: row.degree_thesis?.current_version?.title ?? row.paper_claim?.paper.title ?? '',
        source: row.intakePolicy?.credential.name ?? row.actions[0]?.actorName ?? '',
        state: recordState({ imported: true, status: row.status, collectedAt: row.collectedAt }),
        collected: Boolean(row.collectedAt),
        issue: row.status === 'changes_requested' ? 'changes_requested' : row.intakeIssue,
        reference: row.degree_thesis?.record_code ?? row.paper_claim?.paper.doi ?? null,
      }))
      return { code: 0 as const, data: { items, total } }
    },
  )

  app.post(
    '/intake/queue/:caseId',
    {
      schema: {
        params: Type.Object({ caseId: uuid }),
        body: Type.Object({
          versionId: uuid,
          action: Type.Union([Type.Literal('collect'), Type.Literal('review')]),
          reason: Type.String({ minLength: 3, maxLength: 1000 }),
        }),
        response: { 200: Type.Object({ code: Type.Literal(0) }) },
      },
    },
    async (req) => {
      const { id } = await getConfiguredInstitution(app)
      const actorId = req.user.userId
      const { caseId } = req.params
      const { versionId, action, reason } = req.body
      if (reason.trim().length < 3) throw app.httpErrors.badRequest('Supply a reason')
      await app.prisma.$transaction(async (tx) => {
        const initial = await tx.content_review_cases.findFirst({
          where: { ...scope(id), id: caseId },
        })
        if (!initial) throw app.httpErrors.notFound('Import record not found')
        if (initial.content_type === 'degree_thesis')
          await lockMutationScope(tx, 'degree-thesis', initial.subjectId)
        await lockMutationScope(tx, 'institution-identity', id)
        await assertPermissionManager(app, tx, id, actorId, ['member'])
        const current = await tx.content_review_cases.findFirst({
          where: { ...scope(id), id: caseId, currentVersionId: versionId },
        })
        if (!current || current.status !== 'not_submitted')
          throw app.httpErrors.conflict('Import record changed. Refresh the list')
        const kind = current.content_type === 'paper' ? 'paper' : 'degree_thesis'
        if (kind === 'paper') {
          const claim = await tx.paper_claims.findFirstOrThrow({
            where: { reviewCaseId: caseId, institutionId: id },
          })
          await requireStoredQuality(tx, claim.paperId, id)
        }
        if (action === 'collect') {
          if (current.collectedAt || (await requiresReview(app, tx, id, kind)))
            throw app.httpErrors.conflict('Already collected or approval required')
          await tx.content_review_cases.update({
            where: { id: caseId },
            data: { collectedAt: new Date(), intakeIssue: null, updatedAt: new Date() },
          })
          await tx.content_review_actions.create({
            data: {
              caseId,
              versionId,
              institutionId: id,
              actorId,
              from_status: 'not_submitted',
              to_status: 'not_submitted',
              action: 'collected',
              notes: reason.trim(),
            },
          })
        } else {
          if (kind !== 'paper')
            throw app.httpErrors.badRequest('Review the thesis access settings in the editor first')
          await tx.content_review_cases.update({
            where: { id: caseId },
            data: { intakeIssue: null },
          })
          await tx.content_review_actions.create({
            data: {
              caseId,
              versionId,
              institutionId: id,
              actorId,
              from_status: 'not_submitted',
              to_status: 'not_submitted',
              action: 'intake_verified',
              notes: reason.trim(),
            },
          })
          await submitReviewCase(app, tx, { caseId, actorId, versionId })
        }
      })
      return { code: 0 as const }
    },
  )
}
