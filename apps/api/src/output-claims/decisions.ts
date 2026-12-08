import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../prisma/generated/client'
import { correct, openCorrection } from './corrections'
import { createReviewChange } from '../review/changes'
import { hasGovernedReview } from '../review/configuration'
import { assertPermissionManager } from '../administrators/access'
import { lockMutationScope } from '../utils/advisory-lock'
import { resolveInstitutionIdentifier } from '../utils/institution-identifiers'
import { entry, type OutputStage, type Action, type Trail } from './contract'
import { readPolicy, matchStages, canReview, activePerson, material } from './service'
type Tx = Prisma.TransactionClient
export const decide = async (
  app: FastifyInstance,
  tx: Tx,
  inst: string,
  user: string,
  id: string,
  input: Action,
) => {
  const ref = await tx.institution_output_candidates.findFirst({
    where: { institutionId: inst, id },
    select: { claimId: true },
  })
  if (!ref) throw app.httpErrors.notFound()
  await lockMutationScope(tx, 'paper-claim', ref.claimId)
  await lockMutationScope(tx, 'institution-identity', inst)
  const row = await tx.institution_output_candidates.findUniqueOrThrow({ where: { id } })
  if (row.revision !== input.revision) throw app.httpErrors.conflict('Item changed; reload')
  const current = await readPolicy(tx, inst)
  const notes = input.notes?.trim() ?? ''
  if (!notes && input.action !== 'decline') throw app.httpErrors.badRequest('A reason is required')
  const p = await activePerson(tx, inst, row.personId)
  const m = await material(tx, inst, row.claimId, row.authorId)
  const stages = row.stages as unknown as OutputStage[]
  const nextHistory = (row.history as unknown as Trail[]).slice()
  const own = p?.userId === user
  if (['correct', 'removeCorrection', 'keepCorrection'].includes(input.action))
    return correct(app, tx, inst, user, row, input.action, notes, own)
  if (openCorrection(row.correction) || row.status === 'corrected')
    throw app.httpErrors.conflict('Resolve the correction first')
  if (!current.policy.enabled && input.action !== 'decline')
    throw app.httpErrors.conflict('Output claims are disabled')
  let { status, cursor, hidden, cleared, siteEligible } = row
  let changeId = row.changeId
  let key = row.material,
    revision = row.policyRevision,
    campus = row.campus
  let nextStages = stages
  const advance = ['accept', 'approve'].includes(input.action)
  if (advance && (!m || !p || m.key !== key || !['approved', 'pending_review'].includes(m.status)))
    throw app.httpErrors.conflict('Source changed; reopen and verify')
  if (input.action === 'accept' || input.action === 'decline') {
    if (
      !own ||
      (status !== 'offered' && !(status === 'unit_verified' && input.action === 'accept'))
    )
      throw app.httpErrors.forbidden()
    status = input.action === 'decline' ? 'declined' : 'review'
  } else if (input.action === 'redirect') {
    if (
      status !== 'review' ||
      !m ||
      m.key !== key ||
      !input.recipient ||
      own ||
      user === m.submittedBy ||
      !(await canReview(tx, inst, user, stages[cursor]))
    )
      throw app.httpErrors.forbidden()
    const target = (await resolveInstitutionIdentifier(tx, inst, input.recipient))?.person
    if (
      !target ||
      target.id === row.personId ||
      target.userId === user ||
      !(await activePerson(tx, inst, target.id))
    )
      throw app.httpErrors.badRequest('Select a different active person in this institution')
    const scoped = {
      institutionId: inst,
      claimId: row.claimId,
      authorId: row.authorId,
      personId: target.id,
    }
    if (await tx.institution_output_candidates.findFirst({ where: scoped }))
      throw app.httpErrors.conflict('Candidate already nominated; check their history')
    const route = await matchStages(app, tx, inst, target.id, current.policy, m.units)
    await tx.institution_output_candidates.create({
      data: {
        ...scoped,
        source: 'unit',
        material: m.key,
        campus: current.policy.campus,
        siteEligible: current.policy.site === true,
        stages: route,
        policyRevision: current.revision,
        history: [{ ...entry('offered', user, notes) }],
      },
    })
    status = 'disputed'
  } else if (input.action === 'approve' || input.action === 'dispute') {
    if (
      input.action === 'dispute' &&
      ['offered', 'review'].includes(status) &&
      !(await canReview(tx, inst, user, stages[cursor]))
    ) {
      await assertPermissionManager(app, tx, inst, user)
    } else if (
      own ||
      user === m?.submittedBy ||
      status !== 'review' ||
      !(await canReview(tx, inst, user, stages[cursor]))
    )
      throw app.httpErrors.forbidden()
    if (input.action === 'approve') cursor++
    else status = 'disputed'
  } else if (input.action === 'reopen') {
    await assertPermissionManager(app, tx, inst, user)
    if (
      !p ||
      !m ||
      !['approved', 'pending_review'].includes(m.status) ||
      (['confirmed', 'unit_verified'].includes(status) && row.material === m.key)
    )
      throw app.httpErrors.conflict('Cannot reopen this item')
    if (changeId) {
      const change = await tx.content_review_changes.findUnique({
        where: { id: changeId },
        include: { review_case: true },
      })
      if (
        change?.status === 'pending' &&
        ['pending_review', 'approved'].includes(change.review_case.status)
      )
        throw app.httpErrors.conflict('Resolve the existing formal change first')
    }
    changeId = null
    cleared = false
    siteEligible = current.policy.site === true
    key = m.key
    nextStages = await matchStages(app, tx, inst, p.id, current.policy, m.units)
    revision = current.revision
    campus = current.policy.campus
    cursor = 0
    status = 'offered'
    hidden = false
  } else if (input.action === 'clearSite' || input.action === 'blockSite') {
    await assertPermissionManager(app, tx, inst, user)
    if (
      input.action === 'clearSite' &&
      (!m ||
        m.key !== key ||
        !['approved', 'pending_review'].includes(m.status) ||
        !siteEligible ||
        !current.policy.site ||
        !['confirmed', 'offered', 'review'].includes(status))
    )
      throw app.httpErrors.conflict('Site listing is not permitted for this material')
    cleared = input.action === 'clearSite'
  } else if (input.action === 'hide' || input.action === 'restore') {
    if (!own) await assertPermissionManager(app, tx, inst, user)
    if (status !== 'confirmed' || hidden === (input.action === 'hide'))
      throw app.httpErrors.conflict('Invalid visibility transition')
    hidden = input.action === 'hide'
  } else throw app.httpErrors.badRequest('Unknown decision')
  nextHistory.push(
    entry(
      input.action,
      user,
      notes,
      input.action === 'approve' || input.action === 'dispute'
        ? stages[row.cursor]?.label
        : undefined,
    ),
  )
  if (advance && m && p) {
    while (cursor < stages.length && stages[cursor]!.waive) {
      nextHistory.push(entry('waived', 'policy', String(revision), stages[cursor]!.label))
      cursor++
    }
    if (cursor === stages.length) {
      await tx.$queryRaw`SELECT id FROM papers WHERE id=${m.paperId}::uuid FOR UPDATE`
      const fresh = await material(tx, inst, row.claimId, row.authorId)
      if (fresh?.key !== key || !fresh || !['approved', 'pending_review'].includes(fresh.status))
        throw app.httpErrors.conflict('Source changed; reload')
      const competing = await tx.institution_output_candidates.count({
        where: {
          institutionId: inst,
          claimId: row.claimId,
          OR: [{ authorId: row.authorId }, { personId: p.id }],
          id: { not: id },
          status: { in: ['offered', 'review', 'unit_verified', 'forwarded'] },
        },
      })
      if (competing)
        throw app.httpErrors.conflict('Resolve competing nominations before confirming')
      const existing = await tx.institution_paper_author_bindings.findMany({
        where: {
          institutionId: inst,
          paperId: m.paperId,
          OR: [{ authorId: row.authorId }, { personId: p.id }],
        },
      })
      if (existing.some((b) => b.authorId !== row.authorId || b.personId !== p.id))
        throw app.httpErrors.conflict('Conflicting authorship requires independent verification')
      if (
        !existing.length &&
        fresh.status === 'approved' &&
        (await hasGovernedReview(tx, inst, 'paper'))
      ) {
        const consent = nextHistory.findLast((e) => e.action === 'accept')
        if (!p.userId || consent?.actor !== p.userId)
          throw app.httpErrors.conflict('Current author consent is required')
        const formal = await createReviewChange(
          app,
          inst,
          p.userId,
          'output-' + id + '-' + row.revision,
          {
            subjectType: 'paper',
            subjectId: row.claimId,
            change: { kind: 'attribution', action: 'bind', authorId: row.authorId, personId: p.id },
            notes: 'Authorship claim: ' + id,
          },
          tx,
        )
        changeId = formal.id
        status = 'forwarded'
        nextHistory.push(entry('forwarded', 'policy', formal.caseId))
      } else {
        if (!existing.length)
          await tx.institution_paper_author_bindings.create({
            data: {
              institutionId: inst,
              paperId: m.paperId,
              authorId: row.authorId,
              personId: p.id,
              boundBy: user,
            },
          })
        status = 'confirmed'
      }
    }
  }
  await tx.institution_output_candidates.update({
    where: { id },
    data: {
      cursor,
      status,
      changeId,
      hidden,
      siteEligible,
      cleared,
      material: key,
      policyRevision: revision,
      campus,
      stages: nextStages,
      revision: { increment: 1 },
      history: nextHistory.map((e) => ({ ...e })),
    },
  })
  return { id, revision: row.revision + 1 }
}
