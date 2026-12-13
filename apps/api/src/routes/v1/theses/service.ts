import { isAbstractReference } from '../../../utils/abstract-text'
import crypto from 'node:crypto'
import { importedThesisStatuses, recordState } from '../../../review/record-state'
import { fileReleased } from '../../../review/intake'
import type { FastifyInstance } from 'fastify'
import { markReviewApplied } from '../../../review/rounds'
import { Prisma } from '../../../../prisma/generated/client'
import {
  assertCanReviewContentCase,
  canReviewContentCase,
  decideReviewCase,
  submitReviewCase,
  type ReviewCaseStatus,
} from '../../../review/service'
import { lockMutationScope } from '../../../utils/advisory-lock'
import { getInstitutionAccessById, getUserPlatformRole } from '../../../utils/permissions'
import { assertConfiguredInstitutionId } from '../../../utils/institution-scope'
import {
  PROTECTED_FILE_SECURITY_PROFILE,
  buildProtectedFileAccessUrls,
} from '../../../utils/protected-files'
import type {
  CreateDegreeThesisBody,
  DegreeThesisListQuery,
  DegreeThesisReviewBody,
  DegreeThesisReviewQueueQuery,
  UpdateDegreeThesisBody,
} from './schema'
import { createDegreeThesisRecordCode } from './record-code'

interface RequestAuditContext {
  importMarker?: string
  importCredentialId?: string
  sourceIp?: string | null
  userAgent?: string | null
}

const thesisInclude = {
  institution: { select: { id: true, name: true, slug: true } },
  review_case: {
    include: {
      steps: { orderBy: { step_order: 'asc' as const } },
      actions: {
        where: { action: { not: 'import_receipt' } },
        include: {
          actor: { select: { id: true, name: true } },
          step: { select: { step_order: true, step_name: true } },
        },
        orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
      },
    },
  },
  current_version: true,
  published_version: true,
  versions: { orderBy: { version_number: 'desc' as const } },
} satisfies Prisma.degree_thesesInclude

const publishedThesisInclude = {
  institution: { select: { id: true, name: true, slug: true } },
  published_version: true,
} satisfies Prisma.degree_thesesInclude

type ThesisRecord = Prisma.degree_thesesGetPayload<{ include: typeof thesisInclude }>
type ThesisVersionRecord = ThesisRecord['versions'][number]
type PublishedThesisRecord = Prisma.degree_thesesGetPayload<{
  include: typeof publishedThesisInclude
}>

const normalizeStringArray = (values: string[]): string[] => {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
}

const normalizeInstitutionReference = (value?: string | null): string | null => {
  return value?.trim() || null
}

const versionData = (
  body: CreateDegreeThesisBody | UpdateDegreeThesisBody,
  thesisId: string,
  versionNumber: number,
  actorId: string | null,
  now: Date,
) => ({
  thesisId,
  version_number: versionNumber,
  title: body.title.trim(),
  title_en: body.title_en?.trim() || null,
  author_name: body.author_name.trim(),
  student_id: body.student_id?.trim() || null,
  training_unit: body.training_unit.trim(),
  major: body.major.trim(),
  degree_category: body.degree_category.trim(),
  award_year: body.award_year,
  advisors: normalizeStringArray(body.advisors),
  abstract: body.abstract?.trim() || null,
  keywords: normalizeStringArray(body.keywords),
  language: body.language.trim(),
  visibility: body.visibility,
  fulltext_visibility:
    body.fulltext_visibility === body.visibility ? body.visibility : 'restricted',
  fulltext_embargo_until: body.fulltext_embargo_until
    ? new Date(body.fulltext_embargo_until)
    : null,
  confidentiality_until: body.confidentiality_until
    ? new Date(`${body.confidentiality_until}T00:00:00.000Z`)
    : null,
  fileId: body.file_id ?? null,
  createdBy: actorId,
  createdAt: now,
})

const assertCanAttachFile = async (
  fastify: FastifyInstance,
  userId: string,
  institutionId: string,
  fileId?: string | null,
): Promise<void> => {
  if (!fileId) {
    return
  }
  const file = await fastify.prisma.oss_files.findUnique({ where: { id: fileId } })
  if (!file) {
    throw fastify.httpErrors.notFound('Uploaded thesis file not found')
  }
  if (file.userId !== userId) {
    throw fastify.httpErrors.forbidden('You can only attach a thesis file uploaded by yourself')
  }
  if (
    file.institutionId !== institutionId ||
    file.security_profile !== PROTECTED_FILE_SECURITY_PROFILE ||
    file.prefix !== 'scholar/theses'
  ) {
    throw fastify.httpErrors.badRequest(
      'The thesis file must use the thesis prefix and protected profile for the selected institution',
    )
  }
}

const findThesis = async (fastify: FastifyInstance, id: string): Promise<ThesisRecord> => {
  const thesis = await fastify.prisma.degree_theses.findUnique({
    where: { id },
    include: thesisInclude,
  })
  if (!thesis) {
    throw fastify.httpErrors.notFound('Degree thesis not found')
  }
  await assertConfiguredInstitutionId(fastify, thesis.institutionId)
  return thesis
}

const findThesisByRecordCode = async (
  fastify: FastifyInstance,
  recordCode: string,
): Promise<ThesisRecord> => {
  const thesis = await fastify.prisma.degree_theses.findUnique({
    where: { record_code: recordCode.toLocaleUpperCase('en-US') },
    include: thesisInclude,
  })
  if (!thesis) {
    throw fastify.httpErrors.notFound('Degree thesis not found')
  }
  await assertConfiguredInstitutionId(fastify, thesis.institutionId)
  return thesis
}

const resolveAccess = async (
  fastify: FastifyInstance,
  thesis: ThesisRecord,
  userId: string,
): Promise<{ canEdit: boolean; canReview: boolean; canViewCurrent: boolean }> => {
  const [platformRole, institutionAccess] = await Promise.all([
    getUserPlatformRole(fastify, userId),
    getInstitutionAccessById(fastify, userId, thesis.institutionId),
  ])
  const isPlatformAdmin = platformRole === 'platform_admin'
  const isSubmitter = thesis.submittedBy === userId
  const canReview =
    thesis.review_case.status === 'pending_review' &&
    (await canReviewContentCase(fastify, userId, thesis.review_case))
  const canEdit =
    (isSubmitter || isPlatformAdmin || institutionAccess.can_edit_content) &&
    thesis.review_case.status !== 'pending_review' &&
    thesis.review_case.status !== 'archived'
  return {
    canEdit,
    canReview,
    canViewCurrent:
      isSubmitter || isPlatformAdmin || canReview || institutionAccess.can_edit_content,
  }
}

const isConfidential = (version: ThesisVersionRecord): boolean => {
  return Boolean(
    version.confidentiality_until && version.confidentiality_until.getTime() > Date.now(),
  )
}

const canViewPublishedVersion = async (
  fastify: FastifyInstance,
  thesis: ThesisRecord,
  userId: string | null,
): Promise<boolean> => {
  const version = thesis.published_version
  if (!version || isConfidential(version)) {
    return false
  }
  if (version.visibility === 'public') {
    return true
  }
  if (version.visibility === 'institution' && userId) {
    const access = await getInstitutionAccessById(fastify, userId, thesis.institutionId)
    return access.platform_role === 'platform_admin' || access.institution_role !== null
  }
  return false
}

const formatVersion = (
  fastify: FastifyInstance,
  version: ThesisVersionRecord,
  userId: string | null,
  includePrivateMetadata: boolean,
) => {
  const readable = includePrivateMetadata || (!isConfidential(version) && fileReleased(version))
  const urls =
    version.fileId && userId && readable
      ? buildProtectedFileAccessUrls(fastify, {
          fileId: version.fileId,
          userId,
          paperId: null,
        })
      : null
  return {
    id: version.id,
    version_number: version.version_number,
    title: version.title,
    title_en: version.title_en,
    author_name: version.author_name,
    student_id: includePrivateMetadata ? version.student_id : null,
    training_unit: version.training_unit,
    major: version.major,
    degree_category: version.degree_category,
    award_year: version.award_year,
    advisors: version.advisors,
    abstract: isAbstractReference(version.abstract) ? null : version.abstract,
    keywords: version.keywords,
    language: version.language,
    visibility: version.visibility as 'public' | 'institution' | 'restricted',
    confidentiality_until: version.confidentiality_until
      ? version.confidentiality_until.toISOString().slice(0, 10)
      : null,
    fulltext_visibility: (version.fulltext_visibility ?? version.visibility) as
      | 'public'
      | 'institution'
      | 'restricted',
    fulltext_embargo_until: version.fulltext_embargo_until?.toISOString().slice(0, 10) ?? null,
    has_file: Boolean(version.fileId),
    file_id: readable ? version.fileId : null,
    preview_url: urls?.previewUrl ?? null,
    download_url: urls?.downloadUrl ?? null,
    created_at: version.createdAt.toISOString(),
    submitted_at: version.submittedAt?.toISOString() ?? null,
  }
}

const formatThesis = async (
  fastify: FastifyInstance,
  thesis: ThesisRecord,
  userId: string | null,
  includePrivate: boolean,
) => {
  const access =
    includePrivate && userId
      ? await resolveAccess(fastify, thesis, userId)
      : { canEdit: false, canReview: false, canViewCurrent: false }
  const showPrivate = includePrivate && access.canViewCurrent
  return {
    id: thesis.id,
    record_code: thesis.record_code,
    institution_reference: showPrivate ? thesis.institution_reference : null,
    institution_id: thesis.institutionId,
    institution_name: thesis.institution.name,
    submitted_by: showPrivate ? thesis.submittedBy : null,
    status: (showPrivate ? thesis.review_case.status : 'approved') as ReviewCaseStatus,
    record_state: showPrivate
      ? recordState({
          imported: Boolean(thesis.importCredentialId),
          collectedAt: thesis.review_case.collectedAt,
          status: thesis.review_case.status,
          published: Boolean(thesis.published_version),
          previousVersion: thesis.currentVersionId !== thesis.publishedVersionId,
          confidential: Boolean(
            thesis.published_version && isConfidential(thesis.published_version),
          ),
        })
      : null,
    collected_at:
      (showPrivate
        ? (thesis.review_case.collectedAt ?? thesis.publishedAt)
        : thesis.publishedAt
      )?.toISOString() ?? null,
    intake_issue: showPrivate ? thesis.review_case.intakeIssue : null,
    current_step: showPrivate ? thesis.review_case.currentStep : null,
    decision_notes: showPrivate ? thesis.review_case.decision_notes : null,
    submitted_at:
      (showPrivate
        ? thesis.review_case.submittedAt
        : thesis.published_version?.submittedAt
      )?.toISOString() ?? null,
    published_at: thesis.publishedAt?.toISOString() ?? null,
    created_at: thesis.createdAt.toISOString(),
    updated_at: (showPrivate
      ? thesis.updatedAt
      : (thesis.publishedAt ?? thesis.updatedAt)
    ).toISOString(),
    can_edit: access.canEdit,
    can_review: access.canReview,
    current_version:
      showPrivate && thesis.current_version
        ? formatVersion(fastify, thesis.current_version, userId, true)
        : null,
    published_version: thesis.published_version
      ? formatVersion(fastify, thesis.published_version, userId, showPrivate)
      : null,
    versions: showPrivate
      ? thesis.versions.map((version) => formatVersion(fastify, version, userId, true))
      : [],
    review_steps: showPrivate
      ? thesis.review_case.steps
          .filter((step) => step.roundNumber === thesis.review_case.currentRound)
          .map((step) => ({
            id: step.id,
            order: step.step_order,
            name: step.step_name,
            status: step.status,
            eligible_reviewer_user_ids: step.eligible_reviewer_user_ids,
            resolution_notes: step.resolution_notes,
            review_notes: step.review_notes,
            reviewed_by: step.reviewedBy,
            reviewed_at: step.reviewedAt?.toISOString() ?? null,
          }))
      : [],
    review_history: showPrivate
      ? thesis.review_case.actions.map((action) => ({
          id: action.id,
          action: action.action,
          from_status: action.from_status,
          to_status: action.to_status,
          version_id: action.versionId,
          notes: action.action === 'draft_imported' ? null : action.notes,
          actor_id: action.actorId,
          actor_name: action.actorName ?? action.actor?.name ?? 'Integration',
          step_order: action.step_order ?? action.step?.step_order ?? null,
          step_name: action.step_name ?? action.step?.step_name ?? null,
          created_at: action.createdAt.toISOString(),
        }))
      : [],
  }
}

const formatPublishedThesis = (
  fastify: FastifyInstance,
  thesis: PublishedThesisRecord,
  userId: string | null,
) => {
  const publishedVersion = thesis.published_version
  if (!publishedVersion) {
    throw fastify.httpErrors.notFound('Published degree thesis version not found')
  }
  return {
    id: thesis.id,
    record_code: thesis.record_code,
    institution_reference: null,
    institution_id: thesis.institutionId,
    institution_name: thesis.institution.name,
    submitted_by: null,
    status: 'approved' as const,
    record_state: null,
    collected_at: thesis.publishedAt?.toISOString() ?? null,
    intake_issue: null,
    current_step: null,
    decision_notes: null,
    submitted_at: publishedVersion.submittedAt?.toISOString() ?? null,
    published_at: thesis.publishedAt?.toISOString() ?? null,
    created_at: thesis.createdAt.toISOString(),
    updated_at: (thesis.publishedAt ?? thesis.updatedAt).toISOString(),
    can_edit: false,
    can_review: false,
    current_version: null,
    published_version: formatVersion(fastify, publishedVersion, userId, false),
    versions: [],
    review_steps: [],
    review_history: [],
  }
}

const loadCreateInstitution = async (
  fastify: FastifyInstance,
  userId: string,
  institutionId: string,
): Promise<{ id: string; slug: string }> => {
  await assertConfiguredInstitutionId(fastify, institutionId)
  const [access, institution] = await Promise.all([
    getInstitutionAccessById(fastify, userId, institutionId),
    fastify.prisma.institutions.findUnique({
      where: { id: institutionId },
      select: { id: true, slug: true },
    }),
  ])
  if (!institution) {
    throw fastify.httpErrors.notFound('Institution not found')
  }
  if (access.platform_role !== 'platform_admin' && access.institution_role === null) {
    throw fastify.httpErrors.forbidden(
      'You must be an institution member to submit a degree thesis',
    )
  }
  return institution
}

const assertReviewNodeBelongsToInstitution = async (
  fastify: FastifyInstance,
  institutionId: string,
  reviewNodeId?: string,
): Promise<void> => {
  if (!reviewNodeId) {
    return
  }
  const reviewNode = await fastify.prisma.institution_org_nodes.findFirst({
    where: { id: reviewNodeId, institutionId },
    select: { id: true },
  })
  if (!reviewNode) {
    throw fastify.httpErrors.badRequest(
      'The selected review node does not belong to the selected institution',
    )
  }
}

export const insertThesisRecord = async (
  tx: Prisma.TransactionClient,
  body: CreateDegreeThesisBody,
  userId: string | null,
  institutionSlug: string,
  audit: RequestAuditContext,
): Promise<string> => {
  const initialStatus = audit.importCredentialId ? 'not_submitted' : 'draft'
  const thesisId = crypto.randomUUID()
  const reviewCaseId = crypto.randomUUID()
  const recordCode = createDegreeThesisRecordCode(institutionSlug)
  const now = new Date()
  await tx.content_review_cases.create({
    data: {
      id: reviewCaseId,
      institutionId: body.institution_id,
      content_type: 'degree_thesis',
      subjectId: thesisId,
      submittedBy: userId,
      reviewNodeId: body.review_node_id ?? null,
      status: initialStatus,
      createdAt: now,
      updatedAt: now,
    },
  })
  await tx.degree_theses.create({
    data: {
      id: thesisId,
      institutionId: body.institution_id,
      record_code: recordCode,
      institution_reference: normalizeInstitutionReference(body.institution_reference),
      submittedBy: userId,
      importCredentialId: audit.importCredentialId,
      reviewCaseId,
      createdAt: now,
      updatedAt: now,
    },
  })
  const version = await tx.degree_thesis_versions.create({
    data: versionData(body, thesisId, 1, userId, now),
  })
  await Promise.all([
    tx.degree_theses.update({
      where: { id: thesisId },
      data: { currentVersionId: version.id, updatedAt: now },
    }),
    tx.content_review_cases.update({
      where: { id: reviewCaseId },
      data: { currentVersionId: version.id, updatedAt: now },
    }),
    tx.content_review_actions.create({
      data: {
        caseId: reviewCaseId,
        institutionId: body.institution_id,
        actorId: userId,
        importCredentialId: audit.importCredentialId,
        action: audit.importMarker ? 'draft_imported' : 'draft_created',
        notes: audit.importMarker,
        to_status: initialStatus,
        versionId: version.id,
        sourceIp: audit.sourceIp ?? null,
        userAgent: audit.userAgent?.slice(0, 1000) ?? null,
        createdAt: now,
      },
    }),
  ])
  return thesisId
}

export const createDegreeThesis = async (
  fastify: FastifyInstance,
  body: CreateDegreeThesisBody,
  userId: string,
  audit: RequestAuditContext,
) => {
  if (isAbstractReference(body.abstract))
    throw fastify.httpErrors.badRequest('Expected abstract text, not a file name, path or link')
  const [institution] = await Promise.all([
    loadCreateInstitution(fastify, userId, body.institution_id),
    assertCanAttachFile(fastify, userId, body.institution_id, body.file_id),
    assertReviewNodeBelongsToInstitution(fastify, body.institution_id, body.review_node_id),
  ])
  const thesisId = await fastify.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'degree-thesis-create', `${body.institution_id}:${userId}`)
    return insertThesisRecord(
      tx,
      body,
      userId,
      fastify.config?.INSTITUTION_CODE || institution.slug,
      audit,
    )
  })

  return {
    code: 0 as const,
    data: await formatThesis(fastify, await findThesis(fastify, thesisId), userId, true),
  }
}

export const updateDegreeThesis = async (
  fastify: FastifyInstance,
  id: string,
  body: UpdateDegreeThesisBody,
  userId: string,
  audit: RequestAuditContext,
) => {
  const thesis = await findThesis(fastify, id)
  const access = await resolveAccess(fastify, thesis, userId)
  if (isAbstractReference(body.abstract))
    throw fastify.httpErrors.badRequest('Expected abstract text, not a file name, path or link')
  if (!access.canEdit) {
    throw fastify.httpErrors.forbidden('You cannot edit this degree thesis in its current state')
  }
  if (
    thesis.importCredentialId &&
    body.institution_reference !== undefined &&
    normalizeInstitutionReference(body.institution_reference) !== thesis.institution_reference
  ) {
    throw fastify.httpErrors.conflict('The source reference of an imported thesis cannot change')
  }
  if (body.file_id !== thesis.current_version?.fileId) {
    await assertCanAttachFile(fastify, userId, thesis.institutionId, body.file_id)
  }
  const now = new Date()

  await fastify.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'degree-thesis', thesis.id)
    const current = await tx.degree_theses.findUnique({
      where: { id: thesis.id },
      select: {
        review_case: {
          select: {
            status: true,
            currentStep: true,
            decision_notes: true,
            decidedBy: true,
            decidedAt: true,
          },
        },
      },
    })
    if (
      !current ||
      current.review_case.status === 'pending_review' ||
      current.review_case.status === 'archived'
    ) {
      throw fastify.httpErrors.conflict(
        'The degree thesis changed state while it was being edited; reload and try again',
      )
    }
    const resetReview = current.review_case.status === 'approved'
    const nextStatus = resetReview
      ? thesis.importCredentialId
        ? 'not_submitted'
        : 'draft'
      : current.review_case.status
    const latestVersion = await tx.degree_thesis_versions.findFirst({
      where: { thesisId: thesis.id },
      orderBy: { version_number: 'desc' },
      select: { version_number: true },
    })
    const nextVersion = (latestVersion?.version_number ?? 0) + 1
    const version = await tx.degree_thesis_versions.create({
      data: versionData(body, thesis.id, nextVersion, userId, now),
    })
    await Promise.all([
      tx.degree_theses.update({
        where: { id: thesis.id },
        data: {
          currentVersionId: version.id,
          institution_reference:
            body.institution_reference === undefined
              ? thesis.institution_reference
              : normalizeInstitutionReference(body.institution_reference),
          updatedAt: now,
        },
      }),
      tx.content_review_cases.update({
        where: { id: thesis.reviewCaseId },
        data: {
          currentVersionId: version.id,
          status: nextStatus,
          intakeIssue: null,
          // Collection belongs to the record, not the revision being edited.
          ...(resetReview ? { submittedAt: null } : {}),
          currentStep: resetReview ? null : current.review_case.currentStep,
          decision_notes: resetReview ? null : current.review_case.decision_notes,
          decidedBy: resetReview ? null : current.review_case.decidedBy,
          decidedAt: resetReview ? null : current.review_case.decidedAt,
          updatedAt: now,
        },
      }),
      tx.content_review_actions.create({
        data: {
          caseId: thesis.reviewCaseId,
          institutionId: thesis.institutionId,
          actorId: userId,
          action: 'draft_saved',
          from_status: current.review_case.status,
          to_status: nextStatus,
          versionId: version.id,
          sourceIp: audit.sourceIp ?? null,
          userAgent: audit.userAgent?.slice(0, 1000) ?? null,
          createdAt: now,
        },
      }),
    ])
  })

  return {
    code: 0 as const,
    data: await formatThesis(fastify, await findThesis(fastify, id), userId, true),
  }
}

export const submitDegreeThesis = async (
  fastify: FastifyInstance,
  id: string,
  userId: string,
  audit: RequestAuditContext,
) => {
  const thesis = await findThesis(fastify, id)
  const access = await resolveAccess(fastify, thesis, userId)
  if (
    !access.canEdit ||
    !thesis.currentVersionId ||
    !['draft', 'not_submitted', 'changes_requested'].includes(thesis.review_case.status)
  ) {
    throw fastify.httpErrors.forbidden('This degree thesis cannot be submitted')
  }

  await fastify.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'degree-thesis', thesis.id)
    const current = await tx.degree_theses.findUnique({
      where: { id: thesis.id },
      select: {
        currentVersionId: true,
        reviewCaseId: true,
        review_case: { select: { status: true, reviewNodeId: true } },
      },
    })
    if (
      !current?.currentVersionId ||
      current.currentVersionId !== thesis.currentVersionId ||
      !['draft', 'not_submitted', 'changes_requested'].includes(current.review_case.status)
    ) {
      throw fastify.httpErrors.conflict(
        'The degree thesis changed while it was being submitted; reload and try again',
      )
    }
    if (isAbstractReference(thesis.current_version?.abstract))
      throw fastify.httpErrors.conflict('Correct the abstract before submission')
    const now = new Date()
    await tx.degree_thesis_versions.update({
      where: { id: current.currentVersionId },
      data: { submittedAt: now },
    })
    // The first human to actually submit the imported record becomes its applicant.
    // Keep the originating credential and version attribution unchanged.
    if (thesis.importCredentialId && !thesis.submittedBy) {
      await tx.content_review_cases.update({
        where: { id: current.reviewCaseId },
        data: { submittedBy: userId },
      })
      await tx.degree_theses.update({ where: { id }, data: { submittedBy: userId } })
    }
    await tx.content_review_cases.update({
      where: { id: current.reviewCaseId },
      data: { intakeIssue: null },
    })
    await submitReviewCase(fastify, tx, {
      caseId: current.reviewCaseId,
      actorId: userId,
      versionId: current.currentVersionId,
      reviewNodeId: current.review_case.reviewNodeId,
      ...audit,
    })
    await tx.degree_theses.update({ where: { id }, data: { updatedAt: now } })
  })

  return {
    code: 0 as const,
    data: await formatThesis(fastify, await findThesis(fastify, id), userId, true),
  }
}

export const reviewDegreeThesis = async (
  fastify: FastifyInstance,
  id: string,
  body: DegreeThesisReviewBody,
  userId: string,
  audit: RequestAuditContext,
) => {
  const thesis = await findThesis(fastify, id)
  await assertCanReviewContentCase(fastify, userId, thesis.review_case)

  await fastify.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'degree-thesis', thesis.id)
    const updatedCase = await decideReviewCase(fastify, tx, {
      caseId: thesis.reviewCaseId,
      actorId: userId,
      decision: body.decision,
      notes: body.notes,
      taskId: body.taskId,
      expectedVersionId: body.expectedVersionId,
      ...audit,
    })
    if (updatedCase.status === 'approved' && updatedCase.currentVersionId) {
      const approved = await tx.degree_thesis_versions.findUniqueOrThrow({
        where: { id: updatedCase.currentVersionId, thesisId: id },
        select: { visibility: true, abstract: true },
      })
      if (isAbstractReference(approved.abstract))
        throw fastify.httpErrors.conflict('Correct the abstract before approval')
      const listed = approved.visibility === 'institution' || approved.visibility === 'public'
      await tx.degree_theses.update({
        where: { id },
        data: {
          publishedVersionId: listed ? updatedCase.currentVersionId : null,
          publishedAt: listed ? new Date() : null,
          updatedAt: new Date(),
        },
      })
      await markReviewApplied(tx, thesis.reviewCaseId)
    }
  })

  return {
    code: 0 as const,
    data: await formatThesis(fastify, await findThesis(fastify, id), userId, true),
  }
}

const publishedWhere = async (
  fastify: FastifyInstance,
  userId: string | null,
  query: DegreeThesisListQuery,
): Promise<Prisma.degree_thesesWhereInput> => {
  const configuredInstitutionId = await assertConfiguredInstitutionId(fastify, query.institution_id)
  const [platformRole, memberships] = userId
    ? await Promise.all([
        getUserPlatformRole(fastify, userId),
        fastify.prisma.institution_memberships.findMany({
          where: { userId },
          select: { institutionId: true },
        }),
      ])
    : (['member', []] as const)
  const institutionIds = memberships.map((membership) => membership.institutionId)
  // Administrators use the management queue for closed records, never the reader catalog.
  const visibility: Prisma.degree_thesis_versionsWhereInput = {
    AND: [
      {
        OR: [
          { visibility: 'public' },
          {
            visibility: 'institution',
            thesis: {
              institutionId: {
                in: platformRole === 'platform_admin' ? [configuredInstitutionId] : institutionIds,
              },
            },
          },
        ],
      },
      {
        OR: [{ confidentiality_until: null }, { confidentiality_until: { lte: new Date() } }],
      },
    ],
  }

  const q = query.q?.trim()
  return {
    publishedVersionId: { not: null },
    institutionId: configuredInstitutionId,
    published_version: {
      is: {
        ...visibility,
        training_unit: query.training_unit,
        major: query.major,
        degree_category: query.degree_category,
        award_year: {
          gte: query.year_from,
          lte: query.year_to,
        },
      },
    },
    ...(q
      ? {
          OR: [
            { record_code: { contains: q, mode: 'insensitive' } },
            { institution_reference: { contains: q, mode: 'insensitive' } },
            {
              published_version: {
                is: {
                  OR: [
                    { title: { contains: q, mode: 'insensitive' } },
                    { title_en: { contains: q, mode: 'insensitive' } },
                    { author_name: { contains: q, mode: 'insensitive' } },
                    { abstract: { contains: q, mode: 'insensitive' } },
                  ],
                },
              },
            },
          ],
        }
      : {}),
  }
}

export const listDegreeTheses = async (
  fastify: FastifyInstance,
  query: DegreeThesisListQuery,
  userId: string | null,
) => {
  const where = await publishedWhere(fastify, userId, query)
  const [items, total] = await Promise.all([
    fastify.prisma.degree_theses.findMany({
      where,
      include: publishedThesisInclude,
      orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
      take: query.limit ?? 20,
      skip: query.offset ?? 0,
    }),
    fastify.prisma.degree_theses.count({ where }),
  ])
  return {
    code: 0 as const,
    data: {
      items: items.map((thesis) => formatPublishedThesis(fastify, thesis, userId)),
      total,
    },
  }
}

export const listMyDegreeTheses = async (fastify: FastifyInstance, userId: string) => {
  const institutionId = await assertConfiguredInstitutionId(fastify, null)
  const items = await fastify.prisma.degree_theses.findMany({
    where: { submittedBy: userId, institutionId },
    include: thesisInclude,
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
  })
  return {
    code: 0 as const,
    data: {
      items: await Promise.all(items.map((thesis) => formatThesis(fastify, thesis, userId, true))),
      total: items.length,
    },
  }
}

export const listDegreeThesisReviewQueue = async (
  fastify: FastifyInstance,
  query: DegreeThesisReviewQueueQuery,
  userId: string,
) => {
  const configuredInstitutionId = await assertConfiguredInstitutionId(fastify, query.institution_id)
  const [platformRole, memberships] = await Promise.all([
    getUserPlatformRole(fastify, userId),
    fastify.prisma.institution_memberships.findMany({
      where: {
        userId,
        OR: [{ role: { in: ['owner', 'admin'] } }, { can_review_content: true }],
      },
      select: { institutionId: true },
    }),
  ])
  const reviewInstitutionIds = memberships.map((membership) => membership.institutionId)
  const imported = query.queue === 'imported'
  if (imported && platformRole !== 'platform_admin') {
    const access = await getInstitutionAccessById(fastify, userId, configuredInstitutionId)
    if (!access.can_edit_content)
      throw fastify.httpErrors.forbidden('Content administration required')
  }
  const q = query.q?.trim()
  const where: Prisma.degree_thesesWhereInput = {
    institutionId: configuredInstitutionId,
    ...(imported ? { importCredentialId: { not: null }, publishedVersionId: null } : {}),
    review_case: {
      is: {
        status: imported ? { in: importedThesisStatuses } : 'pending_review',
        ...(imported || platformRole === 'platform_admin'
          ? {}
          : {
              OR: [
                {
                  steps: {
                    some: {
                      status: 'pending',
                      eligible_reviewer_user_ids: { has: userId },
                    },
                  },
                },
                {
                  AND: [
                    { institutionId: { in: reviewInstitutionIds } },
                    { steps: { none: { status: 'pending' } } },
                  ],
                },
              ],
            }),
      },
    },
    ...(q
      ? {
          OR: [
            { record_code: { contains: q, mode: 'insensitive' } },
            { institution_reference: { contains: q, mode: 'insensitive' } },
            {
              current_version: {
                is: {
                  OR: [
                    { title: { contains: q, mode: 'insensitive' } },
                    { author_name: { contains: q, mode: 'insensitive' } },
                    { student_id: { contains: q, mode: 'insensitive' } },
                  ],
                },
              },
            },
          ],
        }
      : {}),
  }
  const [items, total] = await Promise.all([
    fastify.prisma.degree_theses.findMany({
      where,
      include: thesisInclude,
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: query.limit ?? 20,
      skip: query.offset ?? 0,
    }),
    fastify.prisma.degree_theses.count({ where }),
  ])
  return {
    code: 0 as const,
    data: {
      items: await Promise.all(items.map((thesis) => formatThesis(fastify, thesis, userId, true))),
      total,
    },
  }
}

export const getDegreeThesis = async (
  fastify: FastifyInstance,
  id: string,
  userId: string | null,
) => {
  const thesis = await findThesis(fastify, id)
  return formatAccessibleDegreeThesis(fastify, thesis, userId)
}

export const getDegreeThesisByRecordCode = async (
  fastify: FastifyInstance,
  recordCode: string,
  userId: string | null,
) => {
  const thesis = await findThesisByRecordCode(fastify, recordCode)
  return formatAccessibleDegreeThesis(fastify, thesis, userId)
}

const formatAccessibleDegreeThesis = async (
  fastify: FastifyInstance,
  thesis: ThesisRecord,
  userId: string | null,
) => {
  const access = userId
    ? await resolveAccess(fastify, thesis, userId)
    : { canEdit: false, canReview: false, canViewCurrent: false }
  const canViewPublished = await canViewPublishedVersion(fastify, thesis, userId)
  if (!access.canViewCurrent && !canViewPublished) {
    throw fastify.httpErrors.forbidden('You do not have permission to view this degree thesis')
  }
  return {
    code: 0 as const,
    data: await formatThesis(fastify, thesis, userId, access.canViewCurrent),
  }
}

export const getDegreeThesisFacets = async (fastify: FastifyInstance, userId: string | null) => {
  const where = await publishedWhere(fastify, userId, {})
  const theses = await fastify.prisma.degree_theses.findMany({
    where,
    select: {
      published_version: {
        select: {
          training_unit: true,
          major: true,
          degree_category: true,
          award_year: true,
        },
      },
    },
  })
  const versions = theses
    .map((thesis) => thesis.published_version)
    .filter((version): version is NonNullable<typeof version> => version !== null)
  return {
    code: 0 as const,
    data: {
      training_units: [...new Set(versions.map((version) => version.training_unit))].sort(),
      majors: [...new Set(versions.map((version) => version.major))].sort(),
      degree_categories: [...new Set(versions.map((version) => version.degree_category))].sort(),
      award_years: [...new Set(versions.map((version) => version.award_year))].sort(
        (left, right) => right - left,
      ),
    },
  }
}
