import type { RecordState } from './record-state'
import { apiClient } from './client'
import { uploadFile } from './files'

export interface PaperAuthor {
  id: string
  name: string
  email: string | null
  order: number
  order_verified?: boolean
  scholar_id?: string
}

export interface PaperBoundMember {
  bindingId: string
  paperId: string
  institutionPersonId: string
  userId: string | null
  name: string
  avatar: string | null
  authorId: string
  authorName: string
}

export type PaperReviewStatus = RecordState['review']

export interface PaperResponse {
  id: string
  claimId: string | null
  submissionId: string | null
  title: string
  abstract: string | null
  doi: string | null
  journal_name: string | null
  conference_name?: string | null
  preprint_platform?: string | null
  volume?: string | null
  issue?: string | null
  article_number?: string | null
  publish_year: number | null
  publish_date: string | null
  paper_type: number | null
  language: number | null
  citation_count: number | null
  pages: string | null
  keywords: string[]
  authors_complete?: boolean
  authors: PaperAuthor[]
  boundMembers: PaperBoundMember[]
  has_file?: boolean
  oss_file_id: string | null
  preview_url: string | null
  download_url: string | null
  file_url: string | null
  link: string | null
  uploadUserId: string
  uploadUserName: string | null
  institutionId: string | null
  institutionName: string | null
  labId: string | null
  labName: string | null
  reviewStatus: PaperReviewStatus
  recordState?: RecordState
  reviewNotes: string | null
  reviewedAt: string | null
  createdAt: string
  updatedAt: string
}

// The bibliographic fields shared by full records and timeline references.
export type Publication = Pick<PaperResponse,
  'id' | 'title' | 'doi' | 'authors' | 'authors_complete' | 'publish_year' | 'paper_type' |
  'journal_name' | 'conference_name' | 'preprint_platform' | 'volume' | 'issue' | 'pages' | 'article_number'
>

export interface PaperStatusTotals {
  draft: number
  not_submitted: number
  pending_review: number
  changes_requested: number
  approved: number
  archived: number
}

export interface PaperListResponse {
  items: PaperResponse[]
  total: number
  statusTotals: PaperStatusTotals
}

export interface SearchResultItem {
  paperId: string
  text: string
  score: number
  paper?: PaperResponse
}

export interface SearchResponse {
  items: SearchResultItem[]
}

export interface ListPapersParams {
  q?: string
  institution_id?: string
  college?: string
  lab_id?: string
  scholar_id?: string
  author_id?: string
  year_from?: number
  year_to?: number
  paper_type?: number
  language?: number
  review_status?: PaperReviewStatus
  scope?: 'public' | 'institution'
  sort?: 'published' | 'latest' | 'citations' | 'relevance'
  limit?: number
  offset?: number
}

export interface ReviewQueueParams extends ListPapersParams {
  q?: string
  reviewStatus?: PaperReviewStatus
}

export interface InstitutionUploadsParams {
  institution_id: string
  lab_id?: string
  q?: string
  review_status?: PaperReviewStatus
  limit?: number
  offset?: number
}

export async function listPapers(params: ListPapersParams = {}, signal?: AbortSignal): Promise<PaperListResponse> {
  const response = await apiClient.get<PaperListResponse>('/papers', { params, signal })
  return response.data
}

export function listMyPapers(params: ListPapersParams = {}): Promise<PaperListResponse> {
  return apiClient.get<PaperListResponse>('/papers/my', { params }).then((r) => r.data)
}

export function listReviewQueue(params: ReviewQueueParams = {}): Promise<PaperListResponse> {
  return apiClient.get<PaperListResponse>('/papers/review-queue', { params }).then((r) => r.data)
}

export function listInstitutionUploads(params: InstitutionUploadsParams): Promise<PaperListResponse> {
  return apiClient.get<PaperListResponse>('/papers/institution-uploads', { params }).then((r) => r.data)
}

export const getPaper = async (id: string, signal?: AbortSignal): Promise<PaperResponse> => {
  return (await apiClient.get<PaperResponse>(`/papers/${encodeURIComponent(id)}`, { signal })).data
}

export function searchPapers(q: string, limit = 50, offset = 0): Promise<SearchResponse> {
  return apiClient.get<SearchResponse>('/papers/search', { params: { q, limit, offset } }).then((r) => r.data)
}

export function reviewPaper(
  id: string,
  payload: {
    decision: 'approve' | 'request_changes'
    notes?: string
  }
): Promise<PaperResponse> {
  return apiClient.post<PaperResponse>(`/papers/claims/${id}/review`, payload).then((r) => r.data)
}

export interface UploadPaperFields {
  title: string
  doi?: string
  pmid?: string
  publish_year: number
  paper_type: number
  language: number
  institution_id: string
  abstract?: string
  journal_name?: string
  conference_name?: string
  preprint_platform?: string
  volume?: string
  issue?: string
  article_number?: string
  authors?: Array<{ name: string; order: number }>
  authors_complete?: boolean
  citation_count?: number
  pages?: string
  keywords?: string[]
  lab_id?: string
}

const metadataOnly = {}
const submissionAttempts = new WeakMap<object, Map<string, { key: string; fileId?: string }>>()
export class PaperSubmissionConflict extends Error {
  constructor (readonly action: string, readonly paperId: string | null) {
    super('Paper already exists in this institution')
  }
}

export const uploadPaper = async (
  file: File | null,
  fields: UploadPaperFields,
  signal?: AbortSignal
): Promise<PaperResponse> => {
  const fingerprint = JSON.stringify(fields)
  let attempts = submissionAttempts.get(file ?? metadataOnly)
  if (!attempts) {
    attempts = new Map()
    submissionAttempts.set(file ?? metadataOnly, attempts)
  }
  let attempt = attempts.get(fingerprint)
  if (!attempt) {
    attempt = { key: crypto.randomUUID() }
    attempts.set(fingerprint, attempt)
  }
  if (!attempt.fileId && fields.doi) {
    const check = await apiClient.post<{
      code: number
      data: { action: string; paperId: string | null }
    }>(
      '/v1/papers/submission-check',
      { doi: fields.doi, institutionId: fields.institution_id, labId: fields.lab_id },
      { signal }
    )
    if (!['new', 'resubmit'].includes(check.data.data.action)) {
      throw new PaperSubmissionConflict(check.data.data.action, check.data.data.paperId)
    }
  }
  if (file && !attempt.fileId) {
    attempt.fileId = (await uploadFile(file, 'paper', fields.institution_id, signal)).id
  }

  const payload = {
    ...fields,
    oss_file_id: attempt.fileId,
  }

  const paperRes = await apiClient.post<PaperResponse>('/papers/create', payload, {
    signal,
    headers: { 'Idempotency-Key': attempt.key }
  })
  return paperRes.data
}
