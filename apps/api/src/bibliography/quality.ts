import type { Prisma } from '../../prisma/generated/client'
import { loadBibliographySnapshot } from './snapshot'
import { BibliographyConflict } from './identity'
import type { BibliographyIssue, NormalizedPaperMetadata } from './normalize'
import type { BibliographySnapshot } from './snapshot'

const kinds: Record<string, number> = {
  article: 0,
  review: 2,
  editorial: 0,
  note: 0,
  news: 0,
  letter: 0,
  correction: 0,
  conference_paper: 1,
  meeting_abstract: 1,
  thesis: 3,
  report: 5,
  preprint: 6,
}
export const publicationKind = (item: {
  paper_type?: number | null
  document_type?: string | null
}): number | undefined =>
  item.paper_type ??
  (item.document_type && Object.hasOwn(kinds, item.document_type)
    ? kinds[item.document_type]
    : undefined)

const usable = (v: unknown): boolean =>
  typeof v === 'string' &&
  /[\p{L}\p{N}]/u.test(v) &&
  !/^(?:unknown|n\/?a|null|none|tbd|untitled|暂无|待定|未知|待补全|佚名|未填写|无)$/iu.test(
    v.trim(),
  )

const validName = (value: unknown): boolean =>
  typeof value === 'string' &&
  usable(value) &&
  /\p{L}/u.test(value) &&
  !/(?:\bet\s+al\.?|等人?|…|\.\.\.)$/iu.test(value.trim()) &&
  !/[;；\r\n]/u.test(value)

// Validate the merged record: a patch need not resend already verified facts.
export const qualityIssues = (
  item: NormalizedPaperMetadata,
  before: BibliographySnapshot | null,
): BibliographyIssue[] => {
  const issues: BibliographyIssue[] = []
  const fail = (field: string, message: string, code = 'quality_missing'): void => {
    issues.push({ field, message, severity: 'error', code })
  }
  const type =
    publicationKind(item) ??
    before?.paper_type ??
    publicationKind({ document_type: String(before?.document_type ?? '') })
  const doc = item.document_type ?? before?.document_type
  if (!usable(item.title)) fail('title', 'Supply a real publication title')
  if (typeof type !== 'number' || !Number.isInteger(type) || type < 0 || type > 6) {
    fail('paper_type', 'Identify the publication type')
  } else if (
    typeof doc === 'string' &&
    Object.hasOwn(kinds, doc) &&
    kinds[doc] !== type &&
    !(doc === 'review' && type === 0)
  ) {
    fail('paper_type', 'Publication types disagree', 'quality_conflict')
  }
  const year = item.publish_year ?? before?.publish_year
  if (typeof year !== 'number' || year < 1000 || year > new Date().getUTCFullYear() + 1)
    fail('publish_year', 'Supply a valid publication year')
  const required =
    type === 0 || type === 2
      ? 'journal_name'
      : type === 1
        ? 'conference_name'
        : type === 6
          ? 'preprint_platform'
          : null
  for (const field of ['journal_name', 'conference_name', 'preprint_platform'] as const) {
    const name = item[field] ?? before?.[field]
    if (required === field && !usable(name))
      fail(field, 'Supply the publication venue for this type')
    if (required && required !== field && usable(name))
      fail(field, 'Venue does not match the publication type', 'quality_conflict')
  }
  const existing = before?.author_links
  const authors = item.authors
  if (authors === undefined) {
    if (
      before?.authors_complete !== true ||
      !Array.isArray(existing) ||
      !existing.length ||
      existing.some((a, i) => !a.order_verified || a.order !== i + 1 || !validName(a.display_name))
    )
      fail('authors', 'Supply every credited author in original order')
  } else if (!authors.length || authors.some((a) => !validName(a.name))) {
    fail('authors', 'Do not use truncated bylines or institutional authors only')
  } else if (
    new Set(authors.map((a) => a.order)).size !== authors.length ||
    authors.some((a) => !Number.isInteger(a.order) || a.order < 1 || a.order > authors.length)
  ) {
    fail('authors', 'Positions must run from 1 to the number of authors', 'quality_conflict')
  }
  if (item.authors_complete === false || (authors?.length && item.authors_complete !== true))
    fail('authors_complete', 'Confirm the complete byline, including sole authorship')
  return issues
}

export const requirePublicationQuality = (
  item: NormalizedPaperMetadata,
  before: BibliographySnapshot | null,
): void => {
  const issues = qualityIssues(item, before)
  if (!issues.length) return
  const issue = issues[0]
  const error = new BibliographyConflict(
    issue.code,
    issue.field,
    issues.map((i) => i.field + ': ' + i.message).join('; '),
  )
  error.issues.splice(0, 1, ...issues)
  throw error
}

// Recheck staged or historical records at the collection/publication boundary too.
export const requireStoredQuality = async (
  tx: Prisma.TransactionClient,
  paperId: string,
  institutionId: string,
): Promise<void> => {
  const data = await loadBibliographySnapshot(tx, paperId, institutionId)
  requirePublicationQuality(
    { title: String(data.title ?? ''), identifiers: [], paper_id: paperId },
    data,
  )
}
