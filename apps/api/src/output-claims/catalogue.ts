import type { FastifyInstance } from 'fastify'
import { Prisma } from '../../prisma/generated/client'
import { material, readPolicy } from './service'
export const catalogue = async (
  app: FastifyInstance,
  inst: string,
  site: boolean,
  offset: number,
) => {
  const db = app.prisma
  const { policy } = await readPolicy(db, inst)
  if (!policy.enabled || !(site ? policy.site : policy.campus))
    return { enabled: false, items: [], next: null }
  const gate = site ? Prisma.sql`c."siteEligible" AND c.cleared` : Prisma.sql`c.campus`
  const groups = await db.$queryRaw<
    Array<{ id: string; candidates: string[] }>
  >`SELECT c."claimId" AS id,array_agg(c.id ORDER BY c.id) AS candidates FROM institution_output_candidates c
 JOIN paper_claims pc ON pc.id=c."claimId" AND pc."institutionId"=c."institutionId" JOIN content_review_cases rc ON rc.id=pc."reviewCaseId"
 JOIN institution_paper_author_bindings b ON b."paperId"=pc."paperId" AND b."institutionId"=pc."institutionId" AND b."authorId"=c."authorId" AND b."personId"=c."personId"
 WHERE c."institutionId"=${inst}::uuid AND ${gate} AND (c.correction IS NULL OR c.correction='upheld') AND NOT c.hidden AND c.status='confirmed' AND rc.status IN ('approved','pending_review') GROUP BY c."claimId" ORDER BY max(c."createdAt") DESC,c."claimId" LIMIT 26 OFFSET ${offset}`
  const items = []
  for (const group of groups.slice(0, 25)) {
    const offers = await db.institution_output_candidates.findMany({
      where: {
        institutionId: inst,
        id: { in: group.candidates },
        OR: [{ correction: null }, { correction: 'upheld' }],
        hidden: false,
        status: 'confirmed',
        ...(site ? { cleared: true, siteEligible: true } : { campus: true }),
      },
    })
    for (const c of offers) {
      const m = await material(db, inst, c.claimId, c.authorId)
      if (m && m.key === c.material && ['approved', 'pending_review'].includes(m.status)) {
        items.push({
          id: group.id,
          title: m.title,
          doi: m.doi,
          status: m.status === 'approved' ? 'published' : 'provisional',
        })
        break
      }
    }
  }
  return { enabled: true, items, next: groups.length > 25 ? offset + 25 : null }
}
