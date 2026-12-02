import type { Prisma } from '../../prisma/generated/client'

export const hasGovernedReview = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  contentType: 'paper' | 'degree_thesis',
): Promise<boolean> =>
  (await tx.institution_review_workflows.count({
    where: {
      institutionId,
      key: `governed-${contentType}`,
      is_active: true,
      steps: { some: { resolver_type: 'governance' } },
    },
  })) > 0

export const reviewMode = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  contentType: 'paper' | 'degree_thesis',
): Promise<'governed' | 'bound' | 'simple'> => {
  if (await hasGovernedReview(tx, institutionId, contentType)) return 'governed'
  const count = await tx.institution_review_workflow_bindings.count({
    where: {
      institutionId,
      content_type: contentType,
      is_active: true,
      workflow: { is_active: true },
      OR: [
        { binding_type: 'institution_default', nodeId: null },
        { binding_type: 'node_default', nodeId: { not: null } },
      ],
    },
  })
  return count ? 'bound' : 'simple'
}
