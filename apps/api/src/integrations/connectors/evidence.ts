import type { FastifyInstance } from 'fastify'

type Event = 'latest' | 'preview' | 'applied'
interface BatchRow {
  credentialId: string
  event: Event
  id: string
  at: Date
  status: string
  rows: number
}
interface DraftRow {
  credentialId: string
  lastDraftAt: Date
  draftsCreated: number
}
interface Batch {
  id: string
  at: string
  status: string
  rows: number
}
interface History {
  latest: Batch | null
  preview: Batch | null
  applied: Batch | null
}
interface Drafts {
  lastDraftAt: string | null
  draftsCreated: number
}

// Limit in PostgreSQL, not in JS: fetch at most three runs and one draft aggregate per binding.
// Do not join on userId: several integrations can legitimately share one owner.
export const readEvidence = async (
  app: FastifyInstance,
  institutionId: string,
  directoryIds: string[],
  thesisIds: string[],
) => {
  const [runs, drafts] = await Promise.all([
    directoryIds.length
      ? app.prisma.$queryRaw<BatchRow[]>`
      (SELECT DISTINCT ON ("credentialId") "credentialId", 'latest' AS event, id, "createdAt" AS at, status, "expectedRows" AS rows
       FROM institution_directory_runs WHERE "institutionId"=${institutionId}::uuid AND "credentialId"=ANY(${directoryIds}::uuid[])
       ORDER BY "credentialId","createdAt" DESC,sequence DESC)
      UNION ALL
      (SELECT DISTINCT ON ("credentialId") "credentialId", 'preview', id, "validatedAt", status, "expectedRows"
       FROM institution_directory_runs WHERE "institutionId"=${institutionId}::uuid AND "credentialId"=ANY(${directoryIds}::uuid[]) AND "validatedAt" IS NOT NULL
       ORDER BY "credentialId","validatedAt" DESC,sequence DESC)
      UNION ALL
      (SELECT DISTINCT ON ("credentialId") "credentialId", 'applied', id, "appliedAt", status, "expectedRows"
       FROM institution_directory_runs WHERE "institutionId"=${institutionId}::uuid AND "credentialId"=ANY(${directoryIds}::uuid[]) AND "appliedAt" IS NOT NULL
       ORDER BY "credentialId","appliedAt" DESC,sequence DESC)`
      : [],
    thesisIds.length
      ? app.prisma.$queryRaw<DraftRow[]>`
      SELECT split_part(notes, ':', 2) AS "credentialId",max("createdAt") AS "lastDraftAt",count(*)::int AS "draftsCreated"
      FROM content_review_actions WHERE "institutionId"=${institutionId}::uuid AND action='draft_imported'
      AND split_part(notes, ':', 1)='import-v1' AND split_part(notes, ':', 2)=ANY(${thesisIds}::text[])
      GROUP BY split_part(notes, ':', 2)`
      : [],
  ])
  const directory = new Map<string, History>(
    directoryIds.map((id) => [id, { latest: null, preview: null, applied: null }]),
  )
  const theses = new Map<string, Drafts>(
    thesisIds.map((id) => [id, { lastDraftAt: null, draftsCreated: 0 }]),
  )
  for (const r of runs) {
    const target = directory.get(r.credentialId)
    if (target)
      target[r.event] = { id: r.id, at: r.at.toISOString(), status: r.status, rows: r.rows }
  }
  for (const r of drafts)
    theses.set(r.credentialId, {
      lastDraftAt: r.lastDraftAt.toISOString(),
      draftsCreated: r.draftsCreated,
    })
  return { directory, theses }
}
