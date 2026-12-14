import { personNameFields, personName } from '../identity/names'
import type { FastifyInstance } from 'fastify'
import { catalogue } from './catalogue'
import { Prisma } from '../../prisma/generated/client'
import { assertPermissionManager } from '../administrators/access'
import { userAdmitted } from '../directory/policy'
import { eligibleGrantPeople } from '../review/authorization'
import { activePerson, material, readPolicy } from './service'
import type { OutputStage, Trail } from './contract'
export const listOutputs = async (
  app: FastifyInstance,
  inst: string,
  user: string,
  scope: string,
  offset: number,
) => {
  const tx = app.prisma
  const { policy } = await readPolicy(tx, inst)
  const manager = scope === 'manage' || scope === 'corrections'
  if (!policy.enabled && scope !== 'mine' && !manager)
    return { enabled: false, items: [], next: null }
  const own = await tx.institution_people.findUnique({
    where: { institutionId_userId: { institutionId: inst, userId: user } },
  })
  if (manager) await assertPermissionManager(app, tx, inst, user)
  else if (!own || !(await activePerson(tx, inst, own.id)))
    return { enabled: policy.enabled, items: [], next: null }
  if (scope === 'campus') {
    const data = await catalogue(app, inst, false, offset)
    return { ...data, enabled: true }
  }
  const isUnitSpace = scope === 'unit' || scope === 'lab'
  const grants =
    scope === 'queue' || isUnitSpace
      ? await tx.institution_reviewer_grants.findMany({
          where: { personId: own!.id, institutionId: inst, role: 'department', revokedAt: null },
          select: { nodeId: true },
          distinct: ['nodeId'],
        })
      : []
  const allowed: string[] = []
  for (const g of grants)
    if (
      g.nodeId &&
      (await eligibleGrantPeople(tx, inst, 'department', g.nodeId)).some((p) => p.userId === user)
    )
      allowed.push(g.nodeId)
  if ((scope === 'queue' || isUnitSpace) && !allowed.length)
    return { enabled: true, items: [], next: null }
  const filters =
    scope === 'corrections'
      ? Prisma.sql`AND c.correction IN ('open','formal')`
      : scope === 'mine'
        ? Prisma.sql`AND c."personId"=${own!.id}::uuid`
        : scope === 'queue'
          ? Prisma.sql`AND c.status='review' AND (c.correction IS NULL OR c.correction='upheld') AND c."personId"<>${own!.id}::uuid AND (c.stages->c.cursor->>'nodeId') IN (${Prisma.join(allowed)}) AND pc."submittedBy"<>${user}::uuid`
          : isUnitSpace
            ? Prisma.sql`AND EXISTS (SELECT FROM jsonb_array_elements(c.stages) WITH ORDINALITY s(item,ord) WHERE s.ord<=c.cursor AND s.item->>'space'=${scope} AND s.item->>'nodeId' IN (${Prisma.join(allowed)}))`
            : Prisma.empty
  const ids = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT c.id FROM institution_output_candidates c JOIN paper_claims pc ON pc.id=c."claimId" AND pc."institutionId"=c."institutionId" JOIN content_review_cases rc ON rc.id=pc."reviewCaseId" WHERE c."institutionId"=${inst}::uuid ${filters} ORDER BY c."createdAt" DESC,c.id LIMIT 26 OFFSET ${offset}`
  const items = []
  for (const { id } of ids.slice(0, 25)) {
    const c = await tx.institution_output_candidates.findFirst({
      where: { id, institutionId: inst },
      include: { person: { select: personNameFields(inst) } },
    })
    if (!c) continue
    const m = await material(tx, inst, c.claimId, c.authorId)
    const fresh = !!m && m.key === c.material && ['approved', 'pending_review'].includes(m.status)
    const bound =
      fresh &&
      (await tx.institution_paper_author_bindings.count({
        where: {
          institutionId: inst,
          paperId: m.paperId,
          authorId: c.authorId,
          personId: c.personId,
        },
      })) > 0
    const stages = c.stages as unknown as OutputStage[]
    const history = c.history as unknown as Trail[]
    const stageStatus = (space: string) =>
      stages
        .filter((s) => s.space === space)
        .map((s) => ({
          label: s.label,
          state: stages.indexOf(s) < c.cursor ? (s.waive ? 'waived' : 'approved') : 'pending',
        }))
    const link = c.correctionChangeId ?? c.changeId
    const change = link
      ? await tx.content_review_changes.findFirst({
          where: { id: link, institutionId: inst },
          select: { caseId: true, status: true, review_case: { select: { status: true } } },
        })
      : null
    items.push({
      correction: c.correction,
      unitVerified: !!c.unitVerifierId,
      canResolve:
        manager &&
        c.unitVerifierId !== user &&
        own?.id !== c.personId &&
        !history.some((h) => h.actor === user && h.action === 'approve'),
      correctionCaseStatus:
        c.correctionChangeId && change
          ? change.status === 'pending'
            ? change.review_case.status
            : change.status
          : null,
      changeCaseId: change?.caseId ?? null,
      canReopen:
        !!change &&
        (change.status === 'failed' ||
          ['rejected', 'changes_requested', 'archived'].includes(change.review_case.status)),
      id: c.id,
      revision: c.revision,
      title: m?.title ?? '—',
      doi: m?.doi ?? null,
      name: personName(c.person),
      byline: m?.byline ?? '—',
      status: c.status,
      hidden: c.hidden,
      fresh,
      policyRevision: c.policyRevision,
      source: c.source,
      siteEligible: !!(policy.site && c.siteEligible),
      cleared: c.cleared,
      site: !!(
        (!c.correction || c.correction === 'upheld') &&
        policy.site &&
        c.siteEligible &&
        c.cleared &&
        bound &&
        c.status === 'confirmed' &&
        !c.hidden
      ),
      waiting: stages[c.cursor]?.label ?? null,
      personal:
        c.status === 'declined'
          ? 'declined'
          : history
                .slice(history.findLastIndex((e) => e.action === 'reopen') + 1)
                .some((e) => e.action === 'accept')
            ? 'accepted'
            : 'offered',
      lab: stageStatus('lab'),
      unit: stageStatus('unit'),
      campus: !!(
        (!c.correction || c.correction === 'upheld') &&
        policy.campus &&
        c.campus &&
        bound &&
        c.status === 'confirmed' &&
        !c.hidden
      ),
      publicRecord: m?.status === 'approved',
      restricted: m?.restricted ?? true,
      history: history.map(({ action, at, stage, actor, notes }) => ({
        action,
        at,
        stage,
        ...(manager
          ? { actor, notes }
          : scope === 'mine' && ['correct', 'removeCorrection', 'keepCorrection'].includes(action)
            ? { notes }
            : {}),
      })),
    })
  }
  return { enabled: policy.enabled, items, next: ids.length > 25 ? offset + 25 : null }
}
export const lookup = async (
  app: FastifyInstance,
  inst: string,
  user: string,
  admin: boolean,
  q: string,
) => {
  if (admin) await assertPermissionManager(app, app.prisma, inst, user)
  else if (!(await userAdmitted(app.prisma, inst, user))) throw app.httpErrors.forbidden()
  if (!(await readPolicy(app.prisma, inst)).policy.enabled) return []
  const claims = await app.prisma.paper_claims.findMany({
    where: {
      institutionId: inst,
      review_case: { status: { in: ['approved', 'pending_review'] } },
      ...(admin ? {} : { submittedBy: user }),
      paper: {
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { doi: { equals: q, mode: 'insensitive' } },
        ],
      },
    },
    orderBy: { id: 'asc' },
    take: 20,
    include: {
      paper: {
        select: {
          title: true,
          doi: true,
          author_links: {
            where: { contributor_type: 'person' },
            orderBy: { order: 'asc' },
            select: { authorId: true, display_name: true, author: { select: { name: true } } },
          },
        },
      },
    },
  })
  return claims.map((c) => ({
    claimId: c.id,
    title: c.paper.title,
    doi: c.paper.doi,
    authors: c.paper.author_links.map((a) => ({
      id: a.authorId,
      name: a.display_name ?? a.author.name,
    })),
  }))
}
