import type { Prisma } from '../../prisma/generated/client'
import { visibleTimelinePaper } from './timeline-papers'
import { normalizeDoi } from './doi'

type Reader = Pick<Prisma.TransactionClient, 'papers'>
interface LinkInput {
  paper_ids?: string[]
  paper_dois?: string[]
}

export const invalidLink = (message: string): Error =>
  Object.assign(new Error(message), { statusCode: 400 })

export const paperUuid = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value))
    throw invalidLink('Invalid Scholar paper UUID')
  return value.toLowerCase()
}

// Resolve both DOI stores at the import boundary, before applying visibility filters.
// A conflict must not be masked by one of the matching papers being out of scope.
const resolveDoiKeys = async (client: Reader, keys: string[]): Promise<Map<string, string>> => {
  const lookup = new Map<string, string>()
  if (!keys.length) return lookup
  const matches = await client.papers.findMany({
    where: {
      OR: [
        { normalized_doi: { in: keys } },
        { identifiers: { some: { scheme: 'doi', normalized_value: { in: keys } } } },
      ],
    },
    select: {
      id: true,
      normalized_doi: true,
      identifiers: { where: { scheme: 'doi' }, select: { normalized_value: true } },
    },
  })
  for (const paper of matches) {
    const registered = paper.identifiers[0]?.normalized_value
    const doi = registered ?? paper.normalized_doi
    if (
      !doi ||
      (paper.normalized_doi && registered && registered !== paper.normalized_doi) ||
      lookup.has(doi)
    )
      throw invalidLink('Conflicting DOI references; reconcile the bibliography first')
    lookup.set(doi, paper.id)
  }
  return lookup
}

// These are ordered replacement lists, not two lists to silently merge.
export const resolveScholarPaperIds = async (
  client: Reader,
  institutionId: string,
  input: LinkInput,
): Promise<string[] | undefined> => {
  if (input.paper_ids !== undefined && input.paper_dois !== undefined)
    throw invalidLink('Supply paper_ids or paper_dois, not both')
  const ids = input.paper_ids?.map(paperUuid)
  const keys = ids ?? input.paper_dois?.map(normalizeDoi)
  if (!keys?.length) return keys
  if (keys.includes('') || new Set(keys).size !== keys.length)
    throw invalidLink('Paper references must be non-empty and unique')
  const lookup = ids ? null : await resolveDoiKeys(client, keys)
  const refs = lookup ? keys.map((key) => lookup.get(key) ?? '') : keys
  if (refs.includes('')) throw invalidLink('Referenced paper not found at this institution')
  const papers = await client.papers.findMany({
    where: { claims: { some: { institutionId } }, id: { in: refs } },
    select: { id: true },
  })
  if (papers.length !== refs.length)
    throw invalidLink('Referenced paper not found at this institution')
  return refs
}

interface TimelineScope {
  institutionId: string
  scholarId: string | null
  linkedPaperIds?: string[]
}
type Row = Record<string, unknown>
const isRow = (row: unknown): row is Row => !!row && typeof row === 'object' && !Array.isArray(row)

// Resolve external keys only when ingesting a timeline, never when displaying one.
export const resolveTimelineReferences = async (
  client: Reader,
  scope: TimelineScope,
  value: unknown,
): Promise<Row[]> => {
  if (!Array.isArray(value) || !value.every(isRow)) throw invalidLink('Invalid research_timeline')
  const ids = new Set<string>()
  const dois = new Set<string>()
  const periods = value.map((period) => {
    const refs: unknown = period.source_papers === undefined ? [] : period.source_papers
    if (!Array.isArray(refs) || !refs.every(isRow)) throw invalidLink('Invalid source_papers')
    const source_papers = refs.map((ref): Row & { paper_id: string | null; doi: string | null } => {
      const id = ref.paper_id == null ? null : paperUuid(ref.paper_id)
      const doi = typeof ref.doi === 'string' ? normalizeDoi(ref.doi) || null : null
      if (
        !id &&
        (!Number.isInteger(ref.year) || typeof ref.title !== 'string' || !ref.title.trim())
      )
        throw invalidLink('A snapshot without paper_id requires a year and title')
      if (id) ids.add(id)
      if (doi) dois.add(doi)
      return { ...ref, paper_id: id, doi }
    })
    return { ...period, source_papers }
  })
  const { institutionId, scholarId, linkedPaperIds } = scope
  const byDoi = await resolveDoiKeys(client, [...dois])
  for (const id of byDoi.values()) ids.add(id)
  const papers =
    !ids.size || (!scholarId && !linkedPaperIds)
      ? []
      : await client.papers.findMany({
          where: {
            id: { in: [...ids] },
            ...visibleTimelinePaper(institutionId),
            ...(linkedPaperIds
              ? { id: { in: linkedPaperIds } }
              : { scholar_publications: { some: { institutionId, scholarId: scholarId! } } }),
          },
          select: {
            id: true,
            title: true,
            normalized_doi: true,
            publish_year: true,
            abstract: true,
          },
        })
  const byId = new Map(papers.map((p) => [p.id, p]))
  const used = new Set<string>()
  return periods.map((period) => {
    const source_papers = period.source_papers.map((ref) => {
      const doiId = ref.doi ? byDoi.get(ref.doi) : undefined
      const paper = byId.get(ref.paper_id ?? doiId ?? '')
      if (ref.paper_id && !paper)
        throw invalidLink('Timeline paper is not an approved paper linked to this scholar')
      if (ref.doi && paper && doiId !== paper.id)
        throw invalidLink('Timeline paper_id and DOI disagree')
      const key = paper?.id ?? ref.doi
      if (key && used.has(key)) throw invalidLink('Duplicate paper in research_timeline')
      if (key) used.add(key)
      if (!paper) return ref
      if (paper.publish_year == null && !Number.isInteger(ref.year))
        throw invalidLink('Timeline paper requires a publication year')
      return {
        ...ref,
        paper_id: paper.id,
        year: paper.publish_year ?? ref.year,
        title: paper.title,
        doi: paper.normalized_doi ?? ref.doi,
        has_abstract: ref.has_abstract ?? !!paper.abstract?.trim(),
      }
    })
    const withAbstract = source_papers.filter((ref) => ref.has_abstract).length
    return {
      paper_count: source_papers.length,
      papers_with_abstract: withAbstract,
      papers_without_abstract: source_papers.length - withAbstract,
      ...period,
      source_papers,
    }
  })
}
