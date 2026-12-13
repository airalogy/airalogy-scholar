import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../../../prisma/generated/client'
import {
  getIntakePolicy,
  intakeIssue,
  requiresReview,
  type ReleaseGrant,
} from '../../../review/intake'
import { submitReviewCase } from '../../../review/service'
import { hasGovernedReview } from '../../../review/configuration'

// Only invoked for a new record, inside its original insert transaction. Replays never
// re-evaluate policy or change the audience of an existing thesis.
export const applyThesisIntake = async (
  app: FastifyInstance,
  tx: Prisma.TransactionClient,
  institutionId: string,
  credentialId: string,
  id: string,
  grant?: ReleaseGrant,
  collectOnly: boolean = false,
): Promise<{ outcome: string; issue?: string }> => {
  const policy = await getIntakePolicy(tx, institutionId, credentialId, 'degree_thesis')
  // A collection-only client must never follow a changed policy into automatic submission or publication.
  if (collectOnly && (policy?.mode !== 'collect' || grant)) {
    throw app.httpErrors.preconditionFailed('A matching internal collection policy is required')
  }
  if (!policy) throw app.httpErrors.conflict('Configure an intake policy first or use import-draft')
  const thesis = await tx.degree_theses.findUniqueOrThrow({
    where: { id, institutionId, importCredentialId: credentialId },
    include: { current_version: true },
  })
  const version = thesis.current_version!
  const caseId = thesis.reviewCaseId
  const required = await requiresReview(app, tx, institutionId, 'degree_thesis')
  const issue =
    policy.mode === 'review' && (await hasGovernedReview(tx, institutionId, 'degree_thesis'))
      ? 'verify_participants'
      : intakeIssue(policy, required, grant, Boolean(version.fileId))
  const now = new Date()
  const publish = !issue && policy.mode === 'publish'
  const collect = !issue && (publish || policy.mode === 'collect')
  await tx.content_review_cases.update({
    where: { id: caseId },
    data: {
      intakePolicyId: policy.id,
      intakeIssue: issue,
      collectedAt: collect ? now : null,
      ...(publish ? { status: 'approved', decidedAt: now, submittedAt: now } : {}),
    },
  })
  if (policy.mode === 'draft') return { outcome: 'draft' }
  if (!issue && policy.mode === 'review') {
    await tx.degree_thesis_versions.update({
      where: { id: version.id },
      data: { submittedAt: now },
    })
    await submitReviewCase(app, tx, {
      caseId,
      actorId: null,
      importCredentialId: credentialId,
      versionId: version.id,
    })
    return { outcome: 'pending_review' }
  }
  if (publish && grant) {
    await tx.degree_thesis_versions.update({
      where: { id: version.id },
      data: {
        visibility: policy.metadata,
        fulltext_visibility: policy.fulltext,
        release_reference: grant.reference.trim(),
        submittedAt: now,
        fulltext_embargo_until: grant.embargoUntil ? new Date(grant.embargoUntil) : null,
      },
    })
    await tx.degree_theses.update({
      where: { id },
      data: { publishedAt: now, publishedVersionId: version.id, updatedAt: now },
    })
  }
  await tx.content_review_actions.create({
    data: {
      caseId,
      institutionId,
      actorId: null,
      importCredentialId: credentialId,
      action: issue ? 'intake_held' : publish ? 'intake_published' : 'intake_collected',
      from_status: 'not_submitted',
      to_status: publish ? 'approved' : 'not_submitted',
      versionId: version.id,
      notes: issue ?? 'Policy #' + policy.revision,
      createdAt: now,
    },
  })
  return issue ? { outcome: 'held', issue } : { outcome: publish ? 'listed' : 'collected' }
}
