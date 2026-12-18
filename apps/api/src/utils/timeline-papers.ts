import { loadPaperBylines, type BylineReader } from '../bibliography/bylines'
import type { Prisma } from '../../prisma/generated/client'
import type { TimelinePaperInput } from '../ai/research-timeline/types'
import type { ScholarResearchPeriod } from './scholarResearchPeriod'

type LinkReader = Pick<Prisma.TransactionClient, 'institution_scholar_publications'>

export const visibleTimelinePaper = (institutionId: string): Prisma.papersWhereInput => ({
  claims: { some: { institutionId, review_case: { status: 'approved' } } },
})

// Both the queue and the worker must fingerprint exactly the same set of papers.
export const loadTimelineInputs = async (
  client: LinkReader,
  institutionId: string,
  scholarId: string,
): Promise<TimelinePaperInput[]> => {
  const links = await client.institution_scholar_publications.findMany({
    where: { institutionId, scholarId },
    orderBy: [{ display_order: 'asc' }, { paperId: 'asc' }],
    select: {
      paper: {
        select: {
          id: true,
          doi: true,
          normalized_doi: true,
          title: true,
          abstract: true,
          publish_year: true,
          publish_date: true,
          updatedAt: true,
        },
      },
    },
  })
  return links.map(({ paper }) => ({
    id: paper.id,
    doi: paper.doi,
    normalizedDoi: paper.normalized_doi,
    title: paper.title,
    abstract: paper.abstract,
    year: paper.publish_year,
    publicationDate: paper.publish_date,
    updatedAt: paper.updatedAt,
    sourceStatus: 'database_year',
  }))
}

// A snapshot is historical evidence, not a grant to publish a title or a link.
// Resolve pairs (scholar, paper) in one batch; never rebind a deleted ID via DOI.
export const visibleTimelines = async (
  client: LinkReader & BylineReader,
  institutionId: string,
  snapshots: Map<string, ScholarResearchPeriod[]>,
  includeAuthors: boolean,
  authenticated: boolean,
): Promise<Map<string, ScholarResearchPeriod[]>> => {
  const ids = new Set<string>()
  for (const periods of snapshots.values()) {
    for (const period of periods) {
      for (const ref of period.source_papers) if (ref.paper_id) ids.add(ref.paper_id)
    }
  }
  const links = !ids.size
    ? []
    : await client.institution_scholar_publications.findMany({
        where: {
          institutionId,
          ...(!authenticated && { requiresLogin: false }),
          scholarId: { in: [...snapshots.keys()] },
          paperId: { in: [...ids] },
        },
        select: {
          scholarId: true,
          paper: {
            select: {
              id: true,
              title: true,
              doi: true,
              publish_year: true,
              paper_type: true,
              authors_complete: true,
              journal_name: true,
              conference_name: true,
              preprint_platform: true,
              volume: true,
              issue: true,
              pages: true,
              article_number: true,
            },
          },
        },
      })
  const byline = includeAuthors
    ? await loadPaperBylines(
        client,
        [...new Set(links.map((link) => link.paper.id))],
        [institutionId],
        false,
        authenticated,
      )
    : undefined
  const lookup = new Map(links.map(({ scholarId, paper }) => [scholarId + ':' + paper.id, paper]))
  const result = new Map<string, ScholarResearchPeriod[]>()
  for (const [scholarId, periods] of snapshots) {
    result.set(
      scholarId,
      periods.map((period) => {
        const seen = new Set<string>()
        const source_papers = period.source_papers.flatMap((ref) => {
          const live = ref.paper_id && lookup.get(scholarId + ':' + ref.paper_id)
          if (!live || seen.has(live.id)) return []
          seen.add(live.id)
          const { id, publish_year, authors_complete, ...metadata } = live
          return [
            {
              ...ref,
              ...metadata,
              paper_id: id,
              year: publish_year ?? ref.year,
              ...(byline && { authors: byline(id, institutionId), authors_complete, publish_year }),
            },
          ]
        })
        const withAbstract = source_papers.filter((ref) => ref.has_abstract).length
        return {
          ...period,
          source_papers,
          paper_count: source_papers.length,
          papers_with_abstract: withAbstract,
          papers_without_abstract: source_papers.length - withAbstract,
        }
      }),
    )
  }
  return result
}

// CLI tools do not have a Fastify deployment context. Never guess across tenants.
export const timelineInstitution = async (
  client: Pick<Prisma.TransactionClient, 'institutions'>,
): Promise<string> => {
  const slug = process.env.INSTITUTION_SLUG?.trim()
  const matches = await client.institutions.findMany({
    where: slug ? { slug } : {},
    select: { id: true },
    take: 2,
  })
  if (matches.length !== 1) throw new Error('Set INSTITUTION_SLUG to the configured institution')
  return matches[0].id
}
