import { personNameFields, personName } from '../identity/names'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../prisma/generated/client'
import { normalizeDoi } from '../utils/doi'
import { validateGrants } from './delegation'
import { createHash } from 'node:crypto'
import { assertPermissionManager } from '../administrators/access'
import { eligibleGrantPeople } from '../review/authorization'
import { personAdmitted } from '../directory/policy'
import { lockMutationScope } from '../utils/advisory-lock'
import { resolveInstitutionIdentifier } from '../utils/institution-identifiers'
import {
  defaults,
  entry,
  type OutputPolicy,
  type Nomination,
  type ExternalNomination,
  type OutputStage,
} from './contract'
type Tx = Prisma.TransactionClient
export const readPolicy = async (tx: Tx, institutionId: string) => {
  const row = await tx.institution_output_policy.findUnique({ where: { institutionId } })
  return {
    revision: row?.revision ?? 0,
    policy: row ? (row.policy as unknown as OutputPolicy) : defaults,
  }
}
// Read delegate labels at display time. This must not renew the underlying appointment.
const withDelegateNames = async (
  tx: Tx,
  institutionId: string,
  policy: OutputPolicy,
): Promise<OutputPolicy> => {
  if (!policy.delegates?.length) return policy
  const people = await tx.institution_people.findMany({
    where: { institutionId, id: { in: policy.delegates.map((row) => row.personId) } },
    select: { id: true, ...personNameFields(institutionId) },
  })
  const names = new Map(people.map((p) => [p.id, personName(p)]))
  return {
    ...policy,
    delegates: policy.delegates.map((row) => ({
      ...row,
      personName: names.get(row.personId) ?? row.personName,
    })),
  }
}
export const readPolicyForAdmin = async (
  tx: Tx,
  institutionId: string,
): Promise<{ revision: number; policy: OutputPolicy }> => {
  const { policy, revision } = await readPolicy(tx, institutionId)
  return { revision, policy: await withDelegateNames(tx, institutionId, policy) }
}
export const policySave = async (
  app: FastifyInstance,
  id: string,
  user: string,
  revision: number,
  policy: OutputPolicy,
  notes: string,
) =>
  app.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'institution-identity', id)
    await assertPermissionManager(app, tx, id, user)
    const current = await readPolicy(tx, id)
    if (current.revision !== revision) throw app.httpErrors.conflict('Policy changed; reload')
    if (policy.delegates)
      policy = {
        ...policy,
        delegates: await validateGrants(
          app,
          tx,
          id,
          policy.delegates,
          current.policy.delegates ?? [],
        ),
      }
    else if (current.policy.delegates) policy = { ...policy, delegates: current.policy.delegates }
    const before = new Map(
      (current.policy.delegates ?? []).map((g) => [g.personId + ':' + g.nodeId, g]),
    )
    const after = new Map((policy.delegates ?? []).map((g) => [g.personId + ':' + g.nodeId, g]))
    const events = [...new Set([...before.keys(), ...after.keys()])]
      .filter(
        (k) =>
          before.get(k)?.appointmentId !== after.get(k)?.appointmentId ||
          before.get(k)?.verify !== after.get(k)?.verify,
      )
      .map((k) => ({
        institutionId: id,
        actorUserId: user,
        action: 'output_delegate_changed',
        notes: JSON.stringify({
          key: k,
          revision: revision + 1,
          before: before.get(k)?.verify ?? null,
          after: after.get(k)?.verify ?? null,
          appointment: after.get(k)?.appointmentId ?? null,
          notes,
        }),
      }))
    if (events.length) await tx.institution_identity_events.createMany({ data: events })
    for (const s of policy.stages) {
      if (s.nodeId === 'publication') continue
      if (
        !(await tx.institution_org_nodes.count({
          where: { id: s.nodeId, institutionId: id, is_active: true },
        }))
      )
        throw app.httpErrors.badRequest('Select an active unit in this institution')
      if (
        policy.enabled &&
        !s.waive &&
        !(await eligibleGrantPeople(tx, id, 'department', s.nodeId)).some((p) => p.userId)
      )
        throw app.httpErrors.conflict('Grant an active unit reviewer before enabling this stage')
    }
    await tx.institution_output_policy.upsert({
      where: { institutionId: id },
      create: { institutionId: id, revision: revision + 1, policy },
      update: { revision: revision + 1, policy },
    })
    await tx.institution_identity_events.create({
      data: {
        institutionId: id,
        actorUserId: user,
        action: 'output_policy_saved',
        notes: JSON.stringify({ revision: revision + 1, notes, policy }).slice(0, 2000),
      },
    })
    return { revision: revision + 1, policy: await withDelegateNames(tx, id, policy) }
  })
export const material = async (tx: Tx, inst: string, claimId: string, authorId: string) => {
  const c = await tx.paper_claims.findFirst({
    where: { id: claimId, institutionId: inst },
    include: {
      review_case: true,
      paper: {
        select: {
          id: true,
          title: true,
          doi: true,
          bibliography_revision: true,
          author_links: {
            where: { authorId, contributor_type: 'person' },
            include: { author: { select: { name: true } } },
          },
        },
      },
    },
  })
  const line = c?.paper.author_links[0]
  if (!c || !line) return null
  const scoped = c.review_case.currentVersionId
    ? await tx.content_review_participant_scopes.findUnique({
        where: {
          caseId_versionId: { caseId: c.reviewCaseId, versionId: c.review_case.currentVersionId },
        },
        select: { nodeIds: true },
      })
    : null
  const units = (scoped?.nodeIds ?? []).sort()
  const snapshot = [
    c.paperId,
    c.review_case.currentVersionId,
    c.paper.bibliography_revision,
    line.id,
    line.display_name ?? line.author.name,
    c.paper.title,
    c.paper.doi,
    units,
  ]
  const key = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
  return {
    key,
    snapshot,
    units,
    title: c.paper.title,
    doi: c.paper.doi,
    byline: line.display_name ?? line.author.name,
    paperId: c.paperId,
    submittedBy: c.submittedBy,
    status: c.review_case.status,
    restricted: c.fullTextRestricted,
  }
}
export const activePerson = async (tx: Tx, id: string, personId: string) => {
  const p = await tx.institution_people.findFirst({
    where: {
      institutionId: id,
      id: personId,
      is_active: true,
      manually_suspended: false,
      lifecycle_status: 'active',
    },
  })
  return p && (await personAdmitted(tx, id, p.id)) ? p : null
}
export const matchStages = async (
  app: FastifyInstance,
  tx: Tx,
  inst: string,
  p: string,
  policy: OutputPolicy,
  units: string[],
) => {
  const now = new Date()
  const roles = await tx.institution_person_roles.findMany({
    where: {
      institutionId: inst,
      personId: p,
      status: 'active',
      supersededAt: null,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
    },
  })
  const codes = roles.map((r) => r.code)
  if (policy.stages.some((s) => s.codes.length) && !codes.length)
    throw app.httpErrors.conflict(
      'Verify current identity codes before choosing a conditional route',
    )
  const stages = policy.stages.filter(
    (s) => !s.codes.length || s.codes.some((code) => codes.includes(code)),
  )
  if (policy.stages.length && !stages.length)
    throw app.httpErrors.conflict(
      'No attribution route matches the verified identity; configure an explicit fallback',
    )
  const resolved: OutputStage[] = []
  for (const stage of stages) {
    if (stage.nodeId !== 'publication') {
      resolved.push(stage)
      continue
    }
    if (!units.length)
      throw app.httpErrors.conflict('Verify publication units before offering this item')
    const nodes = await tx.institution_org_nodes.findMany({
      where: { institutionId: inst, id: { in: units }, is_active: true },
      orderBy: { id: 'asc' },
    })
    if (nodes.length !== units.length)
      throw app.httpErrors.conflict('Publication unit no longer active')
    for (const n of nodes)
      resolved.push({ ...stage, nodeId: n.id, label: stage.label + ' · ' + n.name })
  }
  return resolved
}
export const offer = async (
  app: FastifyInstance,
  inst: string,
  actor: string,
  input: Nomination | ExternalNomination,
  source: 'staff' | 'adapter' | 'self',
) =>
  app.prisma.$transaction(async (tx) => {
    const resolve = async (): Promise<Nomination> => {
      if (!('doi' in input)) return input
      const doi = normalizeDoi(input.doi)
      if (!doi) throw app.httpErrors.badRequest('Valid DOI required')
      const lines = await tx.paper_claims.findMany({
        where: { institutionId: inst, paper: { normalized_doi: doi } },
        take: 2,
        select: {
          id: true,
          paper: {
            select: {
              author_links: {
                where: { source_key: input.bylineKey, contributor_type: 'person' },
                select: { authorId: true },
              },
            },
          },
        },
      })
      const person = (await resolveInstitutionIdentifier(tx, inst, input.personIdentifier))?.person
      if (!person || lines.length !== 1 || lines[0]!.paper.author_links.length !== 1)
        throw app.httpErrors.notFound('No unambiguous institution byline and person')
      return {
        claimId: lines[0]!.id,
        authorId: lines[0]!.paper.author_links[0]!.authorId,
        personId: person.id,
        notes: input.notes,
      }
    }
    const n = await resolve()
    await lockMutationScope(tx, 'paper-claim', n.claimId)
    await lockMutationScope(tx, 'institution-identity', inst)
    if ('doi' in input && JSON.stringify(n) !== JSON.stringify(await resolve()))
      throw app.httpErrors.conflict('Source references changed')
    const { policy, revision } = await readPolicy(tx, inst)
    if (!policy.enabled) throw app.httpErrors.conflict('Output claims are disabled')
    if (source === 'staff') await assertPermissionManager(app, tx, inst, actor)
    const person = await activePerson(tx, inst, n.personId)
    const m = await material(tx, inst, n.claimId, n.authorId)
    if (!m || !person || !['approved', 'pending_review'].includes(m.status))
      throw app.httpErrors.notFound('Active person or eligible byline not found')
    if (source === 'self' && (person.userId !== actor || m.submittedBy !== actor))
      throw app.httpErrors.forbidden()
    const scope = { institutionId: inst, claimId: n.claimId, authorId: n.authorId }
    const previous = await tx.institution_output_candidates.findUnique({
      where: { institutionId_claimId_authorId_personId: { ...scope, personId: n.personId } },
    })
    if (previous) return { id: previous.id, revision: previous.revision }
    const stages = await matchStages(app, tx, inst, person.id, policy, m.units)
    if (source === 'self' && !stages.some((s) => !s.waive))
      throw app.httpErrors.conflict('Self-nominations require independent unit verification')
    const row = await tx.institution_output_candidates.create({
      data: {
        ...scope,
        personId: person.id,
        material: m.key,
        source,
        siteEligible: policy.site === true,
        campus: policy.campus,
        policyRevision: revision,
        stages,
        history: [{ ...entry('offered', actor, n.notes) }],
      },
    })
    return { id: row.id, revision: 1 }
  })
export const canReview = async (
  tx: Tx,
  inst: string,
  user: string,
  s?: OutputStage,
): Promise<boolean> =>
  !!s &&
  (await eligibleGrantPeople(tx, inst, 'department', s.nodeId)).some((p) => p.userId === user)
