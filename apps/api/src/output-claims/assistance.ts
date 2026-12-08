import type { FastifyInstance } from 'fastify'
import { Type, type Static } from 'typebox'
import { uuid, note, entry, type Trail } from './contract'
import { readPolicy, material, matchStages, activePerson } from './service'
import { resolveInstitutionIdentifier } from '../utils/institution-identifiers'
import { lockMutationScope } from '../utils/advisory-lock'
import { appointment, delegatedUnits } from './delegation'
export const Assist = Type.Object(
  {
    nodeId: uuid,
    claimId: uuid,
    authorId: uuid,
    personIdentifier: Type.String({ minLength: 1, maxLength: 100 }),
    mode: Type.Union([Type.Literal('recommend'), Type.Literal('verify')]),
    notes: note,
    evidenceRef: Type.Optional(note),
  },
  { additionalProperties: false },
)
export const assistedMaterials = async (
  app: FastifyInstance,
  inst: string,
  user: string,
  nodeId: string,
  q: string,
) => {
  const tx = app.prisma
  if (
    !(await delegatedUnits(tx, inst, user, (await readPolicy(tx, inst)).policy)).some(
      (u) => u.id === nodeId,
    )
  )
    throw app.httpErrors.forbidden()
  const rows = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT pc.id FROM paper_claims pc JOIN papers p ON p.id=pc."paperId" JOIN content_review_cases rc ON rc.id=pc."reviewCaseId" JOIN content_review_participant_scopes s ON s."caseId"=rc.id AND s."versionId"=rc."currentVersionId" WHERE pc."institutionId"=${inst}::uuid AND rc.status IN ('approved','pending_review') AND ${nodeId}::uuid=ANY(s."nodeIds") AND (strpos(lower(p.title),lower(${q}))>0 OR lower(p.doi)=lower(${q})) ORDER BY pc.id LIMIT 20`
  const claims = await tx.paper_claims.findMany({
    where: { institutionId: inst, id: { in: rows.map((r) => r.id) } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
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
export const assist = async (
  app: FastifyInstance,
  inst: string,
  user: string,
  input: Static<typeof Assist>,
) =>
  app.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'paper-claim', input.claimId)
    await lockMutationScope(tx, 'institution-identity', inst)
    const { policy, revision } = await readPolicy(tx, inst)
    const grant = (await delegatedUnits(tx, inst, user, policy)).find((g) => g.id === input.nodeId)
    const verify = input.mode === 'verify'
    if (!grant || (verify && !grant.verify)) throw app.httpErrors.forbidden()
    if (verify && !input.evidenceRef?.trim())
      throw app.httpErrors.badRequest('A stable evidence reference is required')
    const target = (await resolveInstitutionIdentifier(tx, inst, input.personIdentifier))?.person
    const p = target && (await activePerson(tx, inst, target.id))
    const m = await material(tx, inst, input.claimId, input.authorId)
    if (
      !p ||
      !(await appointment(tx, inst, p.id, input.nodeId)) ||
      !m ||
      !m.units.includes(input.nodeId) ||
      !['pending_review', 'approved'].includes(m.status)
    )
      throw app.httpErrors.notFound('No eligible unit member or verified material')
    if (p.userId === user || m.submittedBy === user)
      throw app.httpErrors.forbidden('An independent delegate is required')
    const scope = {
      institutionId: inst,
      claimId: input.claimId,
      authorId: input.authorId,
      personId: p.id,
    }
    const old = await tx.institution_output_candidates.findUnique({
      where: { institutionId_claimId_authorId_personId: scope },
    })
    if (
      old &&
      (!verify || old.status === 'unit_verified') &&
      old.material === m.key &&
      old.unitNodeId === input.nodeId &&
      !old.correction &&
      ['offered', 'unit_verified'].includes(old.status)
    )
      return { id: old.id, revision: old.revision }
    if (
      old &&
      (old.status !== 'offered' ||
        old.correction ||
        old.material !== m.key ||
        old.source === 'self' ||
        (old.unitNodeId && old.unitNodeId !== input.nodeId))
    )
      throw app.httpErrors.conflict('Existing claim needs independent review')
    if (verify) {
      const other = await tx.institution_output_candidates.count({
        where: {
          institutionId: inst,
          claimId: input.claimId,
          ...(old ? { id: { not: old.id } } : {}),
          OR: [{ authorId: input.authorId }, { personId: p.id }],
          status: { notIn: ['declined', 'corrected'] },
        },
      })
      const foreign = await tx.institution_paper_author_bindings.count({
        where: {
          institutionId: inst,
          paperId: m.paperId,
          OR: [
            { authorId: input.authorId, personId: { not: p.id } },
            { personId: p.id, authorId: { not: input.authorId } },
          ],
        },
      })
      if (other || foreign)
        throw app.httpErrors.conflict('Competing attribution needs independent review')
    }
    const audit = entry(
      verify ? 'unitVerify' : 'unitRecommend',
      user,
      [input.notes, input.evidenceRef].filter(Boolean).join(' · '),
      grant.name,
    )
    const updates = {
      unitNodeId: grant.id,
      ...(verify
        ? { status: 'unit_verified', unitVerifierId: user, unitSnapshot: m.snapshot }
        : {}),
    }
    const row = old
      ? await tx.institution_output_candidates.update({
          where: { id: old.id },
          data: {
            ...updates,
            revision: { increment: 1 },
            history: [...(old.history as unknown as Trail[]), audit].map((e) => ({ ...e })),
          },
        })
      : await tx.institution_output_candidates.create({
          data: {
            ...scope,
            ...updates,
            source: 'unit',
            material: m.key,
            campus: policy.campus,
            siteEligible: policy.site === true,
            policyRevision: revision,
            stages: await matchStages(app, tx, inst, p.id, policy, m.units),
            history: [{ ...audit }],
          },
        })
    return { id: row.id, revision: row.revision }
  })
