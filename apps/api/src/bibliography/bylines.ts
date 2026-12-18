import type { Prisma } from '../../prisma/generated/client'
import type { FormattedPaperAuthor } from '../routes/papers/service.shared'

export type BylineReader = Pick<
  Prisma.TransactionClient,
  'paper_authors' | 'institution_paper_author_bindings'
>
type Byline = (paperId: string, institutionId: string | null) => FormattedPaperAuthor[]

// Call only with visible paper IDs. Never infer a person's identity from a name.
export const loadPaperBylines = async (
  client: BylineReader,
  paperIds: string[],
  institutionIds: string[],
  includeEmail = false,
): Promise<Byline> => {
  if (!paperIds.length) return () => []
  const paperAuthors = await client.paper_authors.findMany({
    where: { paperId: { in: paperIds } },
    orderBy: [{ paperId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
    select: {
      paperId: true,
      authorId: true,
      order: true,
      display_name: true,
      order_verified: true,
      author: { select: { name: true, email: includeEmail } },
    },
  })

  // An authorship occurrence is not an account. Only link an explicit binding
  // within this claim's institution to an active, public scholar profile.
  const profiles = new Map<string, string>()
  if (paperAuthors.length && institutionIds.length) {
    const bindings = await client.institution_paper_author_bindings.findMany({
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
  const byPaper = new Map<string, typeof paperAuthors>()
  for (const row of paperAuthors) {
    const entries = byPaper.get(row.paperId) ?? []
    entries.push(row)
    byPaper.set(row.paperId, entries)
  }
  return (paperId, institutionId) =>
    (byPaper.get(paperId) ?? []).map((row) => ({
      id: row.authorId,
      name: row.display_name ?? row.author.name,
      email: includeEmail ? (row.author.email ?? null) : null,
      order: row.order,
      order_verified: row.order_verified,
      scholar_id: profiles.get([institutionId, paperId, row.authorId].join(':')),
    }))
}
