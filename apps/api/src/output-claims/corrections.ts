import { accountNames, accountName } from '../identity/names'
import type { FastifyInstance } from 'fastify'
import type { Prisma, institution_output_candidates } from '../../prisma/generated/client'
import { assertPermissionManager } from '../administrators/access'
import { hasGovernedReview } from '../review/configuration'
import { createReviewChange } from '../review/changes'
import { entry, type Trail } from './contract'
export const openCorrection = (s: string | null): boolean => s === 'open' || s === 'formal'
export const correct = async (
  app: FastifyInstance,
  tx: Prisma.TransactionClient,
  inst: string,
  user: string,
  row: institution_output_candidates,
  action: string,
  notes: string,
  own: boolean,
) => {
  const hist = row.history as unknown as Trail[]
  const paper = await tx.paper_claims.findFirstOrThrow({
    where: { id: row.claimId, institutionId: inst },
    include: { review_case: true },
  })
  const binding = {
    institutionId: inst,
    paperId: paper.paperId,
    authorId: row.authorId,
    personId: row.personId,
  }
  const bound = await tx.institution_paper_author_bindings.findFirst({ where: binding })
  let correction = row.correction,
    changeId = row.correctionChangeId,
    status = row.status
  if (action === 'correct') {
    if (
      !own ||
      openCorrection(correction) ||
      !['review', 'confirmed', 'forwarded', 'unit_verified'].includes(status)
    )
      throw app.httpErrors.forbidden()
    correction = 'open'
    changeId = null
  } else {
    await assertPermissionManager(app, tx, inst, user)
    if (
      own ||
      !openCorrection(correction) ||
      user === row.unitVerifierId ||
      hist.some((h) => h.actor === user && ['approve', 'unitVerify'].includes(h.action))
    )
      throw app.httpErrors.forbidden('An independent manager must resolve the correction')
    if (changeId) {
      const prev = await tx.content_review_changes.findUniqueOrThrow({
        where: { id: changeId },
        include: { review_case: true },
      })
      if (
        prev.status === 'pending' &&
        ['approved', 'pending_review'].includes(prev.review_case.status)
      )
        throw app.httpErrors.conflict('Formal review is in progress')
    }
    if (action === 'keepCorrection') {
      correction = 'upheld'
    } else if (!bound) {
      status = 'corrected'
      correction = 'removed'
    } else if (
      paper.review_case.status === 'pending_review' &&
      !(await tx.content_review_rounds.count({
        where: { caseId: paper.reviewCaseId, status: 'approved' },
      }))
    ) {
      await tx.institution_paper_author_bindings.delete({ where: { id: bound.id } })
      status = 'corrected'
      correction = 'removed'
    } else if (
      paper.review_case.status !== 'approved' ||
      !(await hasGovernedReview(tx, inst, 'paper'))
    ) {
      throw app.httpErrors.conflict(
        'Formal review is required; enable the change workflow or restore the archived record first',
      )
    }
  }
  if (
    action !== 'keepCorrection' &&
    bound &&
    paper.review_case.status === 'approved' &&
    (await hasGovernedReview(tx, inst, 'paper'))
  ) {
    await tx.$executeRaw`SAVEPOINT output_correction_referral`
    try {
      const result = await createReviewChange(
        app,
        inst,
        user,
        'claim-correction-' + row.id + '-' + row.revision,
        {
          subjectType: 'paper',
          subjectId: row.claimId,
          change: {
            kind: 'attribution',
            action: 'unbind',
            authorId: row.authorId,
            personId: row.personId,
          },
          notes,
        },
        tx,
      )
      correction = 'formal'
      changeId = result.id
    } catch (error) {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT output_correction_referral`
      if (
        action !== 'correct' ||
        !error ||
        typeof error !== 'object' ||
        !('statusCode' in error) ||
        ![400, 403, 404, 409, 422].includes(Number(error.statusCode))
      )
        throw error
      correction = 'open'
      changeId = null
    }
    await tx.$executeRaw`RELEASE SAVEPOINT output_correction_referral`
  }
  const actor = await tx.users.findUniqueOrThrow({
    where: { id: user },
    select: { name: true, ...accountNames(inst) },
  })
  await tx.institution_output_candidates.update({
    where: { id: row.id },
    data: {
      status,
      correction,
      correctionChangeId: changeId,
      revision: { increment: 1 },
      history: [
        ...hist,
        entry(action, user, notes, accountName(actor)),
        ...(correction === 'formal' ? [entry('formalCorrection', 'policy', '')] : []),
      ].map((e) => ({ ...e })),
    },
  })
  return { id: row.id, revision: row.revision + 1 }
}
