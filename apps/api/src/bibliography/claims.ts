import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import {
  Prisma,
  type paper_claims,
  type institution_intake_policies,
} from '../../prisma/generated/client'
import { requiresReview, intakeIssue } from '../review/intake'
import type { PaperScope } from '../routes/papers/service.shared'
import { submitReviewCase } from '../review/service'
import { enqueuePaperIndex } from './index-queue'
import { hasGovernedReview } from '../review/configuration'

interface ClaimInput {
  paperId: string
  institutionId: string
  userId: string
  scope: PaperScope
  snapshot: Prisma.InputJsonObject
  reviewRequired?: boolean
  policy?: institution_intake_policies | null
  intakeWarnings?: boolean
}

// Imports create a claim only when the institution has none. Never replace an
// existing PDF, submitter, scope, workflow step, rejection or approval.
export const ensureBibliographyClaim = async (
  tx: Prisma.TransactionClient,
  input: ClaimInput,
  fastify?: FastifyInstance,
): Promise<{ claim: paper_claims; created: boolean; reviewPending: boolean }> => {
  const { paperId, institutionId, userId, scope } = input
  const reviewRequired =
    input.reviewRequired || (await hasGovernedReview(tx, institutionId, 'paper'))
  if (reviewRequired && !fastify) throw new Error('A review application context is required')
  await tx.$queryRaw(Prisma.sql`SELECT id FROM papers WHERE id = ${paperId}::uuid FOR UPDATE`)
  const existing = await tx.paper_claims.findFirst({
    where: { paperId, institutionId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  if (existing) return { claim: existing, created: false, reviewPending: false }
  const policy = input.policy
  const mandatory =
    policy && fastify
      ? reviewRequired || (await requiresReview(fastify, tx, institutionId, 'paper'))
      : reviewRequired
  const issue = policy
    ? input.intakeWarnings
      ? 'metadata_warning'
      : intakeIssue(policy, Boolean(mandatory))
    : null
  const submit = policy ? policy.mode === 'review' && !issue : reviewRequired
  const publish = policy ? policy.mode === 'publish' && !issue : !reviewRequired
  const initialStatus = policy ? 'not_submitted' : 'draft'
  const collected = publish || (policy?.mode === 'collect' && !issue)
  const now = new Date()
  const claimId = randomUUID()
  const submission = await tx.paper_submissions.create({
    data: {
      paperId,
      userId,
      institutionId,
      labId: scope.labId,
      metadata_snapshot: input.snapshot,
      createdAt: now,
      updatedAt: now,
    },
  })
  const review = await tx.content_review_cases.create({
    data: {
      institutionId,
      content_type: 'paper',
      subjectId: claimId,
      currentVersionId: submission.id,
      submittedBy: userId,
      reviewNodeId: scope.reviewNodeId,
      status: publish ? 'approved' : initialStatus,
      intakePolicyId: policy?.id,
      intakeIssue: issue,
      collectedAt: collected ? now : null,
      decidedBy: publish && !policy ? userId : null,
      submittedAt: publish ? now : null,
      decidedAt: publish ? now : null,
    },
  })
  const claim = await tx.paper_claims.create({
    data: {
      id: claimId,
      paperId,
      institutionId,
      labId: scope.labId,
      reviewNodeId: scope.reviewNodeId,
      reviewCaseId: review.id,
      submittedBy: userId,
      submissionId: submission.id,
      fullTextRestricted: Boolean(policy),
    },
  })
  await tx.paper_submissions.update({ where: { id: submission.id }, data: { claimId } })
  if (submit && fastify) {
    await submitReviewCase(fastify, tx, {
      caseId: review.id,
      actorId: userId,
      versionId: submission.id,
      reviewNodeId: scope.reviewNodeId,
    })
  } else {
    await tx.content_review_actions.create({
      data: {
        caseId: review.id,
        institutionId,
        actorId: userId,
        action: publish ? 'auto_approved' : collected ? 'policy_collected' : 'policy_held',
        from_status: initialStatus,
        to_status: publish ? 'approved' : initialStatus,
        versionId: submission.id,
        notes: policy
          ? 'Source policy #' + policy.revision + ': ' + (issue ?? policy.mode)
          : 'New claim approved by the self-hosted import policy.',
      },
    })
  }
  await enqueuePaperIndex(tx, paperId)
  return { claim, created: true, reviewPending: Boolean(submit) }
}
