import type { FastifyInstance } from 'fastify'
import { Prisma } from '../../prisma/generated/client'
import { readPolicy } from './service'
import { delegatedUnits } from './delegation'
import { assertPermissionManager } from '../administrators/access'
// Count distinct institutional papers, not signatures; validate the same material snapshot as the inbox.
export const ledger = async (
  app: FastifyInstance,
  inst: string,
  user: string,
  nodeId: string | undefined,
  offset: number,
) => {
  const tx = app.prisma
  const { policy } = await readPolicy(tx, inst)
  if (nodeId) {
    if (!(await delegatedUnits(tx, inst, user, policy)).some((n) => n.id === nodeId))
      throw app.httpErrors.forbidden()
  } else await assertPermissionManager(app, tx, inst, user)
  const unitFilter = nodeId ? Prisma.sql`AND c."unitNodeId"=${nodeId}::uuid` : Prisma.empty
  const [result] = await tx.$queryRaw<
    Array<{ total: number; items: Array<{ id: string; title: string; doi: string | null }> }>
  >`WITH eligible AS (
    SELECT DISTINCT p.id,p.title,p.doi FROM institution_output_candidates c
    JOIN paper_claims pc ON pc.id=c."claimId" AND pc."institutionId"=c."institutionId"
    JOIN papers p ON p.id=pc."paperId" JOIN content_review_cases rc ON rc.id=pc."reviewCaseId"
    JOIN paper_authors line ON line."paperId"=p.id AND line."authorId"=c."authorId" AND line.contributor_type='person'
    JOIN authors a ON a.id=line."authorId"
    LEFT JOIN content_review_participant_scopes sc ON sc."caseId"=rc.id AND sc."versionId"=rc."currentVersionId"
    WHERE c."institutionId"=${inst}::uuid AND c."unitNodeId" IS NOT NULL AND c."unitVerifierId" IS NOT NULL ${unitFilter}
    AND (c.correction IS NULL OR c.correction='upheld') AND c.status IN ('unit_verified','review','confirmed','forwarded')
    AND rc.status IN ('approved','pending_review') AND c."unitSnapshot"=jsonb_build_array(p.id,rc."currentVersionId",p.bibliography_revision,line.id,COALESCE(line.display_name,a.name),p.title,p.doi,ARRAY(SELECT unnest(sc."nodeIds") ORDER BY 1))
  ), page AS (SELECT * FROM eligible ORDER BY id OFFSET ${offset} LIMIT 25)
  SELECT (SELECT count(*)::int FROM eligible) AS total, COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY id) FROM page),'[]'::jsonb) AS items`
  return { ...result!, next: result!.total > offset + 25 ? offset + 25 : null }
}
