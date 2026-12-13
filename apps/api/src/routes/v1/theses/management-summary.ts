import type { FastifyInstance } from 'fastify'
import type { Static } from 'typebox'
import { importedThesisStatuses } from '../../../review/record-state'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { assertCanEditInstitution } from '../../../utils/permissions'
import type { DegreeThesisManagementSummarySchema } from './schema'

export const getThesisManagementSummary = async (
  fastify: FastifyInstance,
  userId: string,
): Promise<Static<typeof DegreeThesisManagementSummarySchema>> => {
  const { id: institutionId } = await getConfiguredInstitution(fastify)
  await assertCanEditInstitution(fastify, userId, institutionId)

  // Counts describe the same snapshot, not a partition: an older version can
  // remain published while a revision is under review.
  const theses = fastify.prisma.degree_theses
  const [total, importedRecords, pendingReview, published, collected, needsAttention] =
    await fastify.prisma.$transaction(
      [
        theses.count({ where: { institutionId } }),
        theses.count({
          where: {
            institutionId,
            importCredentialId: { not: null },
            publishedVersionId: null,
            review_case: { is: { status: { in: importedThesisStatuses } } },
          },
        }),
        theses.count({
          where: { institutionId, review_case: { is: { status: 'pending_review' } } },
        }),
        theses.count({
          where: {
            institutionId,
            publishedVersionId: { not: null },
            published_version: {
              is: {
                visibility: { in: ['institution', 'public'] },
                OR: [
                  { confidentiality_until: null },
                  { confidentiality_until: { lte: new Date() } },
                ],
              },
            },
          },
        }),
        theses.count({
          where: {
            institutionId,
            OR: [
              { publishedVersionId: { not: null } },
              { review_case: { is: { collectedAt: { not: null }, status: { not: 'archived' } } } },
            ],
          },
        }),
        theses.count({
          where: {
            institutionId,
            importCredentialId: { not: null },
            publishedVersionId: null,
            review_case: {
              is: {
                OR: [
                  { status: 'not_submitted', collectedAt: null },
                  { status: 'changes_requested' },
                ],
              },
            },
          },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    )
  return {
    code: 0,
    data: {
      total,
      imported_drafts: importedRecords,
      pending_review: pendingReview,
      published,
      collected,
      needs_attention: needsAttention,
    },
  }
}
