import { accountName, accountNames } from '../../identity/names'
import { recordState } from '../../review/record-state'
import type { FastifyInstance } from 'fastify'
import type { papers as PaperRecord } from '../../../prisma/generated/client'
import type { InstitutionPaperBoundMember } from '../../utils/institution-paper-bindings'
import type { UpdatePaperBody } from './schema'
import type { ClaimRecord, FormattedPaper, PaperScope, SubmissionRecord } from './service.shared'
import { hasGovernedReview } from '../../review/configuration'
import { archiveLegacyPaperReviews } from '../../review/closing'
import { lockMutationScope } from '../../utils/advisory-lock'
import {
  assertCanReviewPaperClaim,
  reviewScopeCoversClaim,
  getInstitutionAccessById,
  getReviewScope,
  getUserPlatformRole,
} from '../../utils/permissions'
import { getUserWorkflowReviewableClaimIds } from '../../utils/institution-org-structure'
import { buildProtectedFileAccessUrls } from '../../utils/protected-files'
import { mergeWhere, normalizeReviewStatus, toClaimRecord } from './service.shared'
import { updateLegacyPaperMetadata } from '../../bibliography/legacy'
import { getConfiguredInstitution } from '../../utils/institution-scope'

export const resolvePaperScope = async (
  fastify: FastifyInstance,
  userId: string,
  requestedInstitutionId?: string,
  requestedLabId?: string,
  requestedReviewNodeId?: string,
): Promise<PaperScope> => {
  const configuredInstitution = await getConfiguredInstitution(fastify)
  if (!requestedInstitutionId && !requestedLabId) {
    throw fastify.httpErrors.badRequest('Institution scope is required when submitting a paper')
  }
  if (requestedInstitutionId && requestedInstitutionId !== configuredInstitution.id) {
    throw fastify.httpErrors.notFound('Institution not found')
  }

  if (requestedLabId) {
    const lab = await fastify.prisma.labs.findUnique({
      where: { id: requestedLabId },
      select: { id: true, institutionId: true },
    })

    if (!lab) {
      throw fastify.httpErrors.notFound('Lab not found')
    }
    if (lab.institutionId !== configuredInstitution.id) {
      throw fastify.httpErrors.notFound('Lab not found')
    }

    if (
      requestedInstitutionId &&
      lab.institutionId &&
      requestedInstitutionId !== lab.institutionId
    ) {
      throw fastify.httpErrors.badRequest(
        'The selected lab does not belong to the selected institution',
      )
    }

    const platformRole = await getUserPlatformRole(fastify, userId)
    if (platformRole !== 'platform_admin') {
      const [labMembership, institutionAccess] = await Promise.all([
        fastify.prisma.lab_memberships.findUnique({
          where: {
            labId_userId: {
              labId: requestedLabId,
              userId,
            },
          },
          select: { id: true },
        }),
        lab.institutionId
          ? getInstitutionAccessById(fastify, userId, lab.institutionId)
          : Promise.resolve(null),
      ])

      if (!labMembership && institutionAccess?.can_edit_content !== true) {
        throw fastify.httpErrors.forbidden('You can only submit papers under labs you belong to')
      }
    }

    let reviewNodeId: string | null = null
    if (requestedReviewNodeId && (lab.institutionId ?? requestedInstitutionId)) {
      const effectiveInstitutionId = lab.institutionId ?? requestedInstitutionId ?? null
      const node = await fastify.prisma.institution_org_nodes.findUnique({
        where: { id: requestedReviewNodeId },
        select: {
          id: true,
          institutionId: true,
          is_active: true,
        },
      })

      if (
        !effectiveInstitutionId ||
        !node ||
        node.institutionId !== effectiveInstitutionId ||
        node.is_active !== true
      ) {
        throw fastify.httpErrors.badRequest(
          'The selected review node does not belong to the selected institution',
        )
      }

      reviewNodeId = node.id
    }

    const institutionId = lab.institutionId ?? requestedInstitutionId
    if (!institutionId) {
      throw fastify.httpErrors.badRequest('The selected lab must belong to an institution')
    }

    return {
      institutionId,
      labId: lab.id,
      reviewNodeId,
    }
  }

  if (requestedInstitutionId) {
    const institution = await fastify.prisma.institutions.findUnique({
      where: { id: requestedInstitutionId },
      select: { id: true },
    })
    if (!institution) {
      throw fastify.httpErrors.notFound('Institution not found')
    }

    const platformRole = await getUserPlatformRole(fastify, userId)
    if (platformRole !== 'platform_admin') {
      const membership = await fastify.prisma.institution_memberships.findUnique({
        where: {
          institutionId_userId: {
            institutionId: requestedInstitutionId,
            userId,
          },
        },
        select: { id: true },
      })

      if (!membership) {
        throw fastify.httpErrors.forbidden(
          'You can only submit papers under institutions you belong to',
        )
      }
    }

    let reviewNodeId: string | null = null
    if (requestedReviewNodeId) {
      const node = await fastify.prisma.institution_org_nodes.findUnique({
        where: { id: requestedReviewNodeId },
        select: {
          id: true,
          institutionId: true,
          is_active: true,
        },
      })

      if (!node || node.institutionId !== requestedInstitutionId || node.is_active !== true) {
        throw fastify.httpErrors.badRequest(
          'The selected review node does not belong to the selected institution',
        )
      }

      reviewNodeId = node.id
    }

    return {
      institutionId: requestedInstitutionId,
      labId: null,
      reviewNodeId,
    }
  }

  throw fastify.httpErrors.badRequest('Institution scope is required when submitting a paper')
}

const buildReviewScopeWhere = async (fastify: FastifyInstance, userId: string) => {
  const reviewScope = await getReviewScope(fastify, userId)
  if (reviewScope.platformRole === 'platform_admin') {
    return {}
  }

  const conditions: Array<Record<string, unknown>> = []
  if (reviewScope.institutionIds.length > 0) {
    conditions.push({ institutionId: { in: reviewScope.institutionIds } })
  }
  if (reviewScope.labIds.length > 0) {
    conditions.push({ labId: { in: reviewScope.labIds } })
  }

  if (conditions.length === 0) {
    throw fastify.httpErrors.forbidden('You do not have permission to review papers')
  }

  return conditions.length === 1 ? conditions[0] : { OR: conditions }
}

export const buildUserReviewableClaimsWhere = async (fastify: FastifyInstance, userId: string) => {
  const institution = await getConfiguredInstitution(fastify)
  const platformRole = await getUserPlatformRole(fastify, userId)
  if (platformRole === 'platform_admin') {
    return { institutionId: institution.id }
  }

  const [scopeWhereResult, workflowClaimIds] = await Promise.all([
    buildReviewScopeWhere(fastify, userId).catch(() => null),
    getUserWorkflowReviewableClaimIds(fastify, userId),
  ])

  const conditions: Array<Record<string, unknown>> = []
  if (scopeWhereResult && Object.keys(scopeWhereResult).length > 0) {
    conditions.push(scopeWhereResult)
  }
  if (workflowClaimIds.length > 0) {
    conditions.push({ id: { in: workflowClaimIds } })
  }

  if (conditions.length === 0) {
    throw fastify.httpErrors.forbidden('You do not have permission to review papers')
  }

  const scope = conditions.length === 1 ? conditions[0] : { OR: conditions }
  return { AND: [{ institutionId: institution.id }, scope] }
}

const assertCanAccessClaim = async (
  fastify: FastifyInstance,
  userId: string | null,
  claim: ClaimRecord | null,
  submission: SubmissionRecord | null,
): Promise<void> => {
  if (userId && !claim && submission?.userId === userId) {
    return
  }

  if (!claim) {
    throw fastify.httpErrors.forbidden('This paper is not publicly available yet')
  }

  const reviewStatus = normalizeReviewStatus(claim.review_status)
  if (reviewStatus === 'approved') {
    return
  }

  if (userId && (submission?.userId === userId || claim.submittedBy === userId)) {
    return
  }

  if (!userId) {
    throw fastify.httpErrors.forbidden('This paper is not publicly available yet')
  }

  await assertCanReviewPaperClaim(fastify, userId, claim)
}

const assertCanManagePaper = async (fastify: FastifyInstance, userId: string): Promise<void> => {
  const platformRole = await getUserPlatformRole(fastify, userId)
  if (platformRole !== 'platform_admin') {
    throw fastify.httpErrors.forbidden(
      'Only platform administrators can modify global paper metadata',
    )
  }
}

export const resolveSubmissionForClaim = async (
  fastify: FastifyInstance,
  claim: ClaimRecord | null,
): Promise<SubmissionRecord | null> => {
  if (!claim) {
    return null
  }

  if (claim.submissionId) {
    const submission = await fastify.prisma.paper_submissions.findUnique({
      where: { id: claim.submissionId },
    })
    if (submission) {
      return submission
    }
  }

  return fastify.prisma.paper_submissions.findFirst({
    where: { claimId: claim.id },
    orderBy: { createdAt: 'desc' },
  })
}

interface FormatPaperBatchInput {
  paper: PaperRecord
  claim: ClaimRecord | null
  submission?: SubmissionRecord | null
  boundMembers?: InstitutionPaperBoundMember[]
}

const resolveBatchSubmissions = async (
  fastify: FastifyInstance,
  items: FormatPaperBatchInput[],
): Promise<Array<SubmissionRecord | null>> => {
  const explicitByKey = new Map<number, SubmissionRecord | null>()
  const submissionIds = new Set<string>()
  const fallbackClaimIds = new Set<string>()
  const claimIdByKey = new Map<number, string>()

  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    if (item.submission !== undefined) {
      explicitByKey.set(index, item.submission)
      continue
    }

    if (!item.claim) {
      explicitByKey.set(index, null)
      continue
    }

    claimIdByKey.set(index, item.claim.id)
    if (item.claim.submissionId) {
      submissionIds.add(item.claim.submissionId)
      continue
    }

    fallbackClaimIds.add(item.claim.id)
  }

  const submissionsById =
    submissionIds.size > 0
      ? new Map(
          (
            await fastify.prisma.paper_submissions.findMany({
              where: { id: { in: [...submissionIds] } },
            })
          ).map((submission) => [submission.id, submission]),
        )
      : new Map<string, SubmissionRecord>()

  for (let index = 0; index < items.length; index++) {
    if (explicitByKey.has(index)) {
      continue
    }

    const claim = items[index].claim
    if (!claim) {
      explicitByKey.set(index, null)
      continue
    }

    if (claim.submissionId) {
      const submission = submissionsById.get(claim.submissionId) ?? null
      explicitByKey.set(index, submission)
      if (!submission) {
        fallbackClaimIds.add(claim.id)
      }
    }
  }

  const fallbackSubmissions =
    fallbackClaimIds.size > 0
      ? await fastify.prisma.paper_submissions.findMany({
          where: {
            claimId: { in: [...fallbackClaimIds] },
          },
          orderBy: [{ claimId: 'asc' }, { createdAt: 'desc' }],
        })
      : []
  const fallbackByClaimId = new Map<string, SubmissionRecord>()
  for (const submission of fallbackSubmissions) {
    if (submission.claimId && !fallbackByClaimId.has(submission.claimId)) {
      fallbackByClaimId.set(submission.claimId, submission)
    }
  }

  return items.map((item, index) => {
    const explicitSubmission = explicitByKey.get(index)
    if (explicitSubmission !== undefined) {
      return (
        explicitSubmission ??
        (claimIdByKey.has(index) ? (fallbackByClaimId.get(claimIdByKey.get(index)!) ?? null) : null)
      )
    }

    const claimId = claimIdByKey.get(index)
    return claimId ? (fallbackByClaimId.get(claimId) ?? null) : null
  })
}

const buildFormattedPaper = (
  fastify: FastifyInstance,
  paper: PaperRecord,
  claim: ClaimRecord | null,
  viewerUserId: string | null,
  resolvedSubmission: SubmissionRecord | null,
  boundMembers: InstitutionPaperBoundMember[],
  paperAuthors: Array<{
    authorId: string
    order: number
    display_name?: string | null
    order_verified: boolean
  }>,
  profiles: Map<string, string>,
  authorMap: Map<string, { name: string; email: string | null }>,
  uploaderMap: Map<string, { name: string | null }>,
  institutionMap: Map<string, { name: string | null }>,
  labMap: Map<string, { name: string | null }>,
  ossFileMap: Map<string, { id: string }>,
  hideFile: boolean,
): FormattedPaper => {
  const uploaderId = resolvedSubmission?.userId ?? claim?.submittedBy ?? ''
  const institutionId = claim?.institutionId ?? resolvedSubmission?.institutionId ?? null
  const labId = claim?.labId ?? resolvedSubmission?.labId ?? null
  const ossFile = resolvedSubmission?.oss_file_id
    ? (ossFileMap.get(resolvedSubmission.oss_file_id) ?? null)
    : null
  const fileUrls =
    ossFile && !hideFile && viewerUserId
      ? buildProtectedFileAccessUrls(fastify, {
          fileId: ossFile.id,
          userId: viewerUserId,
          paperId: paper.id,
        })
      : null

  return {
    id: paper.id,
    claimId: claim?.id ?? null,
    submissionId: resolvedSubmission?.id ?? null,
    title: paper.title,
    abstract: paper.abstract,
    doi: paper.doi,
    journal_name: paper.journal_name,
    conference_name: paper.conference_name,
    preprint_platform: paper.preprint_platform,
    volume: paper.volume,
    issue: paper.issue,
    article_number: paper.article_number,
    authors_complete: paper.authors_complete,
    publish_year: paper.publish_year,
    publish_date: paper.publish_date ? paper.publish_date.toISOString().split('T')[0] : null,
    paper_type: paper.paper_type,
    language: paper.language,
    citation_count: paper.citation_count,
    pages: paper.pages,
    keywords: paper.keywords,
    authors: paperAuthors.map((paperAuthor) => {
      const author = authorMap.get(paperAuthor.authorId)
      return {
        id: paperAuthor.authorId,
        name: paperAuthor.display_name ?? author?.name ?? '',
        email: viewerUserId ? (author?.email ?? null) : null,
        order: paperAuthor.order,
        order_verified: paperAuthor.order_verified,
        scholar_id: profiles.get([institutionId, paper.id, paperAuthor.authorId].join(':')),
      }
    }),
    boundMembers,
    has_file: Boolean(ossFile),
    oss_file_id: hideFile ? null : (ossFile?.id ?? null),
    preview_url: fileUrls?.previewUrl ?? null,
    download_url: fileUrls?.downloadUrl ?? null,
    file_url: fileUrls?.previewUrl ?? null,
    link: (paper.link as string | null) ?? null,
    uploadUserId: uploaderId,
    uploadUserName: uploaderMap.get(uploaderId)?.name ?? null,
    institutionId,
    institutionName: institutionId ? (institutionMap.get(institutionId)?.name ?? null) : null,
    labId,
    labName: labId ? (labMap.get(labId)?.name ?? null) : null,
    reviewNodeId: claim?.reviewNodeId ?? null,
    reviewWorkflowId: claim?.reviewWorkflowId ?? null,
    currentReviewStep: claim?.currentReviewStep ?? null,
    ...(claim?.review_status === 'not_submitted'
      ? {
          recordState: recordState({
            imported: true,
            status: claim.review_status,
            collectedAt: claim.collectedAt ?? null,
          }),
        }
      : {}),
    reviewStatus: claim ? normalizeReviewStatus(claim.review_status) : 'pending_review',
    reviewNotes: claim?.review_notes ?? null,
    reviewedAt: claim?.reviewedAt ? claim.reviewedAt.toISOString() : null,
    createdAt: (
      resolvedSubmission?.createdAt ??
      claim?.createdAt ??
      (paper.createdAt as Date)
    ).toISOString(),
    updatedAt: (
      resolvedSubmission?.updatedAt ??
      claim?.updatedAt ??
      (paper.updatedAt as Date)
    ).toISOString(),
  }
}

export async function formatPapers(
  fastify: FastifyInstance,
  items: FormatPaperBatchInput[],
  viewerUserId: string | null,
): Promise<FormattedPaper[]> {
  if (items.length === 0) {
    return []
  }

  const resolvedSubmissions = await resolveBatchSubmissions(fastify, items)
  const paperIds = [...new Set(items.map((item) => item.paper.id as string))]
  const uploaderIds = [
    ...new Set(
      resolvedSubmissions
        .map((submission, index) => submission?.userId ?? items[index].claim?.submittedBy ?? null)
        .filter((value): value is string => Boolean(value)),
    ),
  ]
  const institutionIds = [
    ...new Set(
      items
        .map(
          (item, index) =>
            item.claim?.institutionId ?? resolvedSubmissions[index]?.institutionId ?? null,
        )
        .filter((value): value is string => Boolean(value)),
    ),
  ]
  const labIds = [
    ...new Set(
      items
        .map((item, index) => item.claim?.labId ?? resolvedSubmissions[index]?.labId ?? null)
        .filter((value): value is string => Boolean(value)),
    ),
  ]
  const ossFileIds = [
    ...new Set(
      resolvedSubmissions
        .map((submission) => submission?.oss_file_id ?? null)
        .filter((value): value is string => Boolean(value)),
    ),
  ]

  // A published record may have a restricted file. Submitters retain access;
  // only standing review permissions apply after the workflow has finished.
  const restrictedFiles = items.map(({ claim }, i) =>
    claim?.review_status === 'approved' &&
    claim.fullTextRestricted &&
    resolvedSubmissions[i]?.oss_file_id &&
    claim.submittedBy !== viewerUserId &&
    resolvedSubmissions[i]?.userId !== viewerUserId
      ? claim
      : null,
  )
  const [reviewScope, ossFiles, paperAuthors, users, institutions, labs] = await Promise.all([
    viewerUserId && restrictedFiles.some(Boolean) ? getReviewScope(fastify, viewerUserId) : null,
    ossFileIds.length > 0
      ? fastify.prisma.oss_files.findMany({
          where: { id: { in: ossFileIds } },
          select: { id: true },
        })
      : Promise.resolve([]),
    fastify.prisma.paper_authors.findMany({
      where: { paperId: { in: paperIds } },
      orderBy: [{ paperId: 'asc' }, { order: 'asc' }],
    }),
    uploaderIds.length > 0
      ? fastify.prisma.users.findMany({
          where: { id: { in: uploaderIds } },
          select: {
            id: true,
            name: true,
            ...accountNames({ slug: fastify.deployment?.institution?.slug ?? '' }),
          },
        })
      : Promise.resolve([]),
    institutionIds.length > 0
      ? fastify.prisma.institutions.findMany({
          where: { id: { in: institutionIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    labIds.length > 0
      ? fastify.prisma.labs.findMany({
          where: { id: { in: labIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ])

  const authorIds = [...new Set(paperAuthors.map((paperAuthor) => paperAuthor.authorId))]
  const authors =
    authorIds.length > 0
      ? await fastify.prisma.authors.findMany({
          where: { id: { in: authorIds } },
          select: { id: true, name: true, email: true },
        })
      : []

  // An authorship occurrence is not an account. Only link an explicit binding
  // within this claim's institution to an active, public scholar profile.
  const profiles = new Map<string, string>()
  if (paperAuthors.length && institutionIds.length) {
    const bindings = await fastify.prisma.institution_paper_author_bindings.findMany({
      where: {
        paperId: { in: paperIds },
        institutionId: { in: institutionIds },
        person: {
          is_active: true,
          lifecycle_status: 'active',
          manually_suspended: false,
          scholarId: { not: null },
        },
      },
      select: {
        paperId: true,
        institutionId: true,
        authorId: true,
        person: {
          select: {
            institutionId: true,
            scholarId: true,
            scholar: { select: { public_basics: { select: { institutionId: true } } } },
          },
        },
      },
    })
    for (const b of bindings) {
      if (
        b.person.institutionId === b.institutionId &&
        b.person.scholarId &&
        b.person.scholar?.public_basics.some((v) => v.institutionId === b.institutionId)
      )
        profiles.set([b.institutionId, b.paperId, b.authorId].join(':'), b.person.scholarId)
    }
  }
  const paperAuthorsByPaperId = new Map<
    string,
    Array<{
      authorId: string
      order: number
      display_name?: string | null
      order_verified: boolean
    }>
  >()
  for (const paperAuthor of paperAuthors) {
    const current = paperAuthorsByPaperId.get(paperAuthor.paperId) ?? []
    current.push({
      authorId: paperAuthor.authorId,
      order: paperAuthor.order,
      display_name: paperAuthor.display_name,
      order_verified: paperAuthor.order_verified,
    })
    paperAuthorsByPaperId.set(paperAuthor.paperId, current)
  }

  const authorMap = new Map(
    authors.map((author) => [
      author.id,
      {
        name: author.name,
        email: author.email,
      },
    ]),
  )
  const uploaderMap = new Map(
    users.map((user) => [
      user.id,
      {
        name: accountName(user),
      },
    ]),
  )
  const institutionMap = new Map(
    institutions.map((institution) => [
      institution.id,
      {
        name: institution.name,
      },
    ]),
  )
  const labMap = new Map(
    labs.map((lab) => [
      lab.id,
      {
        name: lab.name,
      },
    ]),
  )
  const ossFileMap = new Map(ossFiles.map((file) => [file.id, file]))

  return items.map((item, index) =>
    buildFormattedPaper(
      fastify,
      item.paper,
      item.claim,
      viewerUserId,
      resolvedSubmissions[index] ?? null,
      item.boundMembers ?? [],
      paperAuthorsByPaperId.get(item.paper.id) ?? [],
      profiles,
      authorMap,
      uploaderMap,
      institutionMap,
      labMap,
      ossFileMap,
      Boolean(
        restrictedFiles[index] &&
        !(reviewScope && reviewScopeCoversClaim(reviewScope, restrictedFiles[index])),
      ),
    ),
  )
}

export async function formatPaper(
  fastify: FastifyInstance,
  paper: PaperRecord,
  claim: ClaimRecord | null,
  viewerUserId: string | null,
  submission?: SubmissionRecord | null,
  boundMembers: InstitutionPaperBoundMember[] = [],
): Promise<FormattedPaper> {
  const [formatted] = await formatPapers(
    fastify,
    [
      {
        paper,
        claim,
        submission,
        boundMembers,
      },
    ],
    viewerUserId,
  )

  return formatted
}

export const resolvePaperAccess = async (
  fastify: FastifyInstance,
  id: string,
  userId: string | null,
): Promise<{
  paper: PaperRecord
  claim: ClaimRecord | null
  submission: SubmissionRecord | null
  institutionId: string
}> => {
  const configuredInstitution = await getConfiguredInstitution(fastify)
  const paper = await fastify.prisma.papers.findUnique({ where: { id } })
  if (!paper) {
    throw fastify.httpErrors.notFound('Paper not found')
  }

  const ownSubmission = userId
    ? await fastify.prisma.paper_submissions.findFirst({
        where: {
          paperId: id,
          userId,
          institutionId: configuredInstitution.id,
        },
        orderBy: { createdAt: 'desc' },
      })
    : null

  const ownClaim = ownSubmission?.claimId
    ? await fastify.prisma.paper_claims.findUnique({
        where: { id: ownSubmission.claimId },
        include: { review_case: true },
      })
    : null
  let claim = ownClaim ? toClaimRecord(ownClaim) : null
  let submission: SubmissionRecord | null = ownSubmission

  if (!claim) {
    const approvedClaim = await fastify.prisma.paper_claims.findFirst({
      where: {
        paperId: id,
        institutionId: configuredInstitution.id,
        review_case: { status: 'approved' },
      },
      include: { review_case: true },
      orderBy: [{ review_case: { decidedAt: 'desc' } }, { updatedAt: 'desc' }],
    })
    claim = approvedClaim ? toClaimRecord(approvedClaim) : null
  }

  if (!claim && userId) {
    const reviewScopeWhere = await buildUserReviewableClaimsWhere(fastify, userId).catch(() => ({}))
    if (Object.keys(reviewScopeWhere).length > 0) {
      const reviewableClaim = await fastify.prisma.paper_claims.findFirst({
        where: mergeWhere(
          { paperId: id, institutionId: configuredInstitution.id },
          reviewScopeWhere,
        ),
        include: { review_case: true },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      })
      claim = reviewableClaim ? toClaimRecord(reviewableClaim) : null
    }
  }

  if (!submission) {
    submission = await resolveSubmissionForClaim(fastify, claim)
  }

  await assertCanAccessClaim(fastify, userId, claim, submission)

  return { paper, claim, submission, institutionId: configuredInstitution.id }
}

export async function getPaper(fastify: FastifyInstance, id: string, userId: string | null) {
  const { paper, claim, submission } = await resolvePaperAccess(fastify, id, userId)
  return formatPaper(fastify, paper, claim, userId, submission)
}

export async function updatePaper(
  fastify: FastifyInstance,
  id: string,
  body: UpdatePaperBody,
  userId: string,
) {
  await assertCanManagePaper(fastify, userId)
  const configuredInstitution = await getConfiguredInstitution(fastify)
  const paper = await fastify.prisma.papers.findUnique({ where: { id } })
  if (!paper) {
    throw fastify.httpErrors.notFound('Paper not found')
  }

  const claims = await fastify.prisma.paper_claims.findMany({
    where: { paperId: id, institutionId: configuredInstitution.id },
    include: { review_case: true },
    orderBy: { createdAt: 'asc' },
  })
  if (claims.length === 0) {
    throw fastify.httpErrors.notFound('Paper not found')
  }
  const foreignClaim = await fastify.prisma.paper_claims.findFirst({
    where: { paperId: id, institutionId: { not: configuredInstitution.id } },
    select: { id: true },
  })
  if (foreignClaim) {
    throw fastify.httpErrors.conflict(
      'This legacy paper is linked to another institution and cannot be edited in single-institution mode',
    )
  }
  await fastify.prisma.$transaction(
    async (tx) => {
      await lockMutationScope(tx, 'institution-identity', configuredInstitution.id)
      if (await hasGovernedReview(tx, configuredInstitution.id, 'paper'))
        throw fastify.httpErrors.conflict(
          'Use a versioned change request for governed paper metadata',
        )
      await updateLegacyPaperMetadata(tx, id, body, {
        institutionId: configuredInstitution.id,
        actorUserId: userId,
        source: 'paper_editor',
      })
    },
    { timeout: 30000 },
  )

  return getPaper(fastify, id, userId)
}

export async function deletePaper(fastify: FastifyInstance, id: string, userId: string) {
  await assertCanManagePaper(fastify, userId)
  const configuredInstitution = await getConfiguredInstitution(fastify)
  const paper = await fastify.prisma.papers.findUnique({ where: { id } })
  if (!paper) {
    throw fastify.httpErrors.notFound('Paper not found')
  }

  const claims = await fastify.prisma.paper_claims.findMany({
    where: { paperId: id, institutionId: configuredInstitution.id },
  })
  if (claims.length === 0) {
    throw fastify.httpErrors.notFound('Paper not found')
  }
  const foreignClaim = await fastify.prisma.paper_claims.findFirst({
    where: { paperId: id, institutionId: { not: configuredInstitution.id } },
    select: { id: true },
  })
  if (foreignClaim) {
    throw fastify.httpErrors.conflict(
      'This legacy paper is linked to another institution and cannot be deleted in single-institution mode',
    )
  }
  const claimIds = claims.map((claim) => claim.id)
  await fastify.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'institution-identity', configuredInstitution.id)
    if (await hasGovernedReview(tx, configuredInstitution.id, 'paper'))
      throw fastify.httpErrors.conflict(
        'Use institutional withdrawal; governed papers cannot be deleted directly',
      )
    await tx.$queryRawUnsafe('SELECT id FROM papers WHERE id = $1::uuid FOR UPDATE', id)
    const editions = await tx.$queryRawUnsafe<Array<{ status: string }>>(
      'SELECT e.status FROM bibliometric_editions e JOIN paper_indicators i ON i."editionId" = e.id WHERE i."paperId" = $1::uuid FOR SHARE OF e',
      id,
    )
    if (editions.some((edition) => edition.status === 'published')) {
      throw fastify.httpErrors.conflict(
        'This paper is referenced by a published bibliometric edition and cannot be deleted',
      )
    }
    await archiveLegacyPaperReviews(tx, configuredInstitution.id, claimIds, userId)
  })

  return { message: 'Paper archived; review history retained' }
}
