import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import type { PrismaClient } from '../../prisma/generated/client'
import { executeNextReviewChange } from '../../src/review/execution'
import { submitReviewCase } from '../../src/review/service'
interface School {
  app: FastifyInstance
  institution: { id: string }
  owner: { id: string }
  member: { id: string }
  platform: { id: string }
  base: string
  token: (id: string) => string
  user: (name: string) => Promise<{ id: string }>
  post: (url: string, payload: object, actor?: string) => Promise<LightMyRequestResponse>
}
const ok = (r: LightMyRequestResponse) => {
  assert.equal(r.statusCode, 200, r.body)
  return r.json().data
}
export const exerciseOutputClaims = async (
  db: PrismaClient,
  a: School,
  b: School,
): Promise<void> => {
  const seed = async (f: School) => {
    const institutionId = f.institution.id,
      base = f.base + '/output-claims'
    const reviewer = await f.user('output-reviewer'),
      librarian = await f.user('output-final')
    const person = async (userId: string, internalId: string) =>
      db.institution_people.create({
        data: {
          institutionId,
          userId,
          internalId,
          key: internalId,
          normalizedInternalId: internalId.toLowerCase(),
          name: 'Example Person',
        },
      })
    const author = await person(f.member.id, 'AUTHOR')
    const r = await person(reviewer.id, 'UNIT'),
      l = await person(librarian.id, 'FINAL')
    const node = await db.institution_org_nodes.create({
      data: { institutionId, name: 'Sample unit', key: 'review' },
    })
    const pos = await db.institution_org_positions.create({
      data: { institutionId, key: 'review', nodeId: node.id, name: 'Unit reviewer' },
    })
    await db.institution_org_appointments.create({
      data: { institutionId, key: 'review', positionId: pos.id, personId: r.id },
    })
    const grant = async (role: string, personId: string, nodeId?: string) =>
      ok(
        await f.post(f.base + '/review-governance/grants', {
          role,
          personId,
          ...(nodeId ? { nodeId } : {}),
          startsAt: new Date(Date.now() - 1000).toISOString(),
          endsAt: null,
          notes: 'Fixture appointment verification',
        }),
      )
    const unitGrant = await grant('department', r.id, node.id)
    await grant('library_final', l.id)
    ok(
      await f.app.inject({
        method: 'PUT',
        url: f.base + '/review-governance/workflows/paper',
        headers: { authorization: 'Bearer ' + f.token(f.owner.id) },
        payload: {
          name: 'Final review',
          steps: [
            {
              name: 'Institution final',
              groups: [{ kind: 'role', role: 'library_final' }],
              deadlineHours: 24,
            },
          ],
        },
      }),
    )
    const paper = async () => {
      const now = new Date(),
        claimId = randomUUID()
      const work = await db.papers.create({
        data: {
          title: 'Synthetic private title',
          doi: '',
          paper_type: 0,
          publish_year: 2025,
          journal_name: 'Journal',
          authors_complete: true,
          createdAt: now,
          updatedAt: now,
        },
      })
      const signer = await db.authors.create({
        data: { name: 'Example Person', createdAt: now, updatedAt: now },
      })
      await db.paper_authors.create({
        data: {
          paperId: work.id,
          authorId: signer.id,
          order: 1,
          order_verified: true,
          display_name: signer.name,
        },
      })
      const sub = await db.paper_submissions.create({
        data: {
          institutionId,
          paperId: work.id,
          userId: f.owner.id,
          metadata_snapshot: { title: work.title },
        },
      })
      const review = await db.content_review_cases.create({
        data: {
          institutionId,
          content_type: 'paper',
          subjectId: claimId,
          submittedBy: f.owner.id,
          currentVersionId: sub.id,
        },
      })
      await db.paper_claims.create({
        data: {
          id: claimId,
          institutionId,
          paperId: work.id,
          reviewCaseId: review.id,
          submittedBy: f.owner.id,
          submissionId: sub.id,
          fullTextRestricted: true,
        },
      })
      await db.$transaction((tx) =>
        submitReviewCase(f.app, tx, { caseId: review.id, actorId: f.owner.id, versionId: sub.id }),
      )
      return {
        claimId,
        authorId: signer.id,
        paperId: work.id,
        caseId: review.id,
        versionId: sub.id,
        personId: author.id,
      }
    }
    const list = async (scope: string, user: string) =>
      ok(
        await f.app.inject({
          url: base + '?scope=' + scope,
          headers: { authorization: 'Bearer ' + f.token(user) },
        }),
      )
    const offer = (w: { claimId: string; authorId: string; personId: string }) =>
      f.post(base + '/suggest', {
        claimId: w.claimId,
        authorId: w.authorId,
        personId: w.personId,
        notes: 'Verified fixture reference',
      })
    const act = (id: string, revision: number, action: string, actor: string) =>
      f.post(
        base + '/decisions',
        { items: [{ id, revision, action, notes: 'Fixture decision' }] },
        actor,
      )
    const set = (waive: boolean, campus: boolean) =>
      f.post(base + '/policy', {
        policy: {
          enabled: true,
          site: campus,
          campus,
          stages: [
            { label: 'Optional lab', space: 'lab', nodeId: node.id, codes: [], waive: true },
            { label: 'Responsible unit', space: 'unit', nodeId: node.id, codes: [], waive },
          ],
        },
        revision: 0,
        notes: 'Fixture policy',
      })
    return {
      reviewer,
      librarian,
      author,
      r,
      node,
      unitGrant,
      base,
      offer,
      act,
      set,
      list,
      paper,
      grant,
    }
  }
  const A = await seed(a),
    B = await seed(b),
    w = await A.paper(),
    w2 = await B.paper()
  assert.equal((await A.offer(w)).statusCode, 409)
  ok(await A.set(false, true))
  ok(await B.set(true, false))
  assert.equal((await A.offer({ ...w, personId: B.author.id })).statusCode, 404)
  assert.equal((await A.offer(w2)).statusCode, 404)
  const one = ok(await A.offer(w)),
    two = ok(await B.offer(w2))
  assert.equal(ok(await A.offer(w)).id, one.id)
  assert.equal((await A.list('mine', A.reviewer.id)).items.length, 0)
  assert.equal((await A.act(one.id, 1, 'accept', A.reviewer.id)).statusCode, 403)
  ok(await A.act(one.id, 1, 'accept', a.member.id))
  ok(await B.act(two.id, 1, 'accept', b.member.id))
  assert.equal((await A.act(one.id, 1, 'approve', A.reviewer.id)).statusCode, 409)
  assert.equal((await A.list('queue', A.reviewer.id)).items[0].lab[0].state, 'waived')
  assert.equal((await A.list('campus', a.member.id)).items.length, 0)
  assert.equal((await B.list('mine', b.member.id)).items[0].status, 'confirmed')
  assert.equal((await B.list('campus', b.member.id)).items.length, 0)
  ok(
    await a.post(a.base + '/review-governance/grants/' + A.unitGrant.id + '/revoke', {
      notes: 'Fixture revocation',
    }),
  )
  assert.equal((await A.act(one.id, 2, 'approve', A.reviewer.id)).statusCode, 403)
  await A.grant('department', A.r.id, A.node.id)
  ok(await A.act(one.id, 2, 'dispute', A.reviewer.id))
  ok(await A.act(one.id, 3, 'reopen', a.owner.id))
  ok(await A.act(one.id, 4, 'accept', a.member.id))
  const before = await db.institution_paper_author_bindings.count({
    where: { institutionId: a.institution.id, paperId: w.paperId },
  })
  assert.equal(before, 0)
  const second = await A.paper(),
    another = ok(await A.offer(second))
  ok(await A.act(another.id, 1, 'accept', a.member.id))
  const bulk = (rev: number) =>
    a.post(
      A.base + '/decisions',
      {
        items: [
          { id: one.id, revision: 5, action: 'approve', notes: 'First' },
          { id: another.id, revision: rev, action: 'approve', notes: 'Second' },
        ],
      },
      A.reviewer.id,
    )
  assert.equal((await bulk(1)).statusCode, 409)
  assert.equal((await A.list('queue', A.reviewer.id)).items.length, 2)
  ok(await bulk(2))
  assert.equal((await A.list('unit', A.reviewer.id)).items.length, 2)
  assert.equal((await A.list('unit', a.member.id)).items.length, 0)
  const campus = await A.list('campus', A.reviewer.id)
  assert.equal(campus.items.length, 2)
  assert.deepEqual(Object.keys(campus.items[0]).sort(), ['doi', 'id', 'status', 'title'])
  assert.equal(campus.items[0].status, 'provisional')
  ok(await A.act(one.id, 6, 'hide', a.member.id))
  assert.equal((await A.list('campus', a.member.id)).items.length, 1)
  ok(await A.act(one.id, 7, 'restore', a.member.id))
  const final = await db.content_review_tasks.findFirstOrThrow({
    where: { step: { caseId: w.caseId }, role: 'library_final' },
  })
  const decision = { decision: 'approve', versionId: w.versionId, notes: 'Verified publication' }
  assert.notEqual(
    (await a.post('/v1/reviews/tasks/' + final.id + '/decision', decision, a.member.id)).statusCode,
    200,
  )
  ok(await a.post('/v1/reviews/tasks/' + final.id + '/decision', decision, A.librarian.id))
  assert.ok(
    (await A.list('campus', a.member.id)).items.some(
      (item: { status: string }) => item.status === 'published',
    ),
  )
  assert.equal(
    (await db.paper_claims.findUniqueOrThrow({ where: { id: w.claimId } })).fullTextRestricted,
    true,
  )
  const third = await A.paper(),
    c = ok(await A.offer(third))
  await db.papers.update({
    where: { id: third.paperId },
    data: { bibliography_revision: { increment: 1 } },
  })
  assert.equal((await A.act(c.id, 1, 'accept', a.member.id)).statusCode, 409)
  ok(await A.act(c.id, 1, 'reopen', a.owner.id))
  ok(await A.act(c.id, 2, 'decline', a.member.id))
  const published = async () => ok(await a.app.inject({ url: A.base + '/catalogue' })).items
  assert.equal((await published()).length, 0)
  assert.equal((await A.act(one.id, 8, 'clearSite', a.member.id)).statusCode, 403)
  ok(await A.act(one.id, 8, 'clearSite', a.owner.id))
  assert.deepEqual(Object.keys((await published())[0]).sort(), ['doi', 'id', 'status', 'title'])
  a.app.deployment.contentAccess = 'authenticated'
  assert.equal((await a.app.inject({ url: A.base + '/catalogue' })).statusCode, 401)
  a.app.deployment.contentAccess = 'public'
  const withdraw = async (withdrawn: boolean) => {
    const request = ok(
      await a.app.inject({
        method: 'POST',
        url: '/v1/reviews/changes',
        headers: {
          authorization: 'Bearer ' + a.token(a.member.id),
          'idempotency-key': randomUUID(),
        },
        payload: {
          subjectType: 'paper',
          subjectId: w.claimId,
          change: { kind: 'institutional_withdrawal', withdrawn },
          notes: 'Fixture verified request',
        },
      }),
    )
    const task = await db.content_review_tasks.findFirstOrThrow({
      where: { step: { caseId: request.caseId }, role: 'library_final' },
    })
    ok(
      await a.post(
        '/v1/reviews/tasks/' + task.id + '/decision',
        { decision: 'approve', versionId: request.id, notes: 'Fixture final review' },
        A.librarian.id,
      ),
    )
    assert.ok(await executeNextReviewChange(a.app))
  }
  await withdraw(true)
  assert.equal((await published()).length, 0)
  await withdraw(false)
  assert.equal((await published()).length, 1)
  ok(await A.act(one.id, 9, 'blockSite', a.owner.id))
  assert.equal((await published()).length, 0)
  const nominated = await B.paper(),
    doi = '10.1234/' + randomUUID()
  await db.papers.update({ where: { id: nominated.paperId }, data: { doi, normalized_doi: doi } })
  await db.paper_authors.update({
    where: { paperId_authorId: { paperId: nominated.paperId, authorId: nominated.authorId } },
    data: { source_key: 'line-1' },
  })
  const machine = async (scope: string) => {
    const c = await db.institution_api_credentials.create({
      data: {
        institutionId: b.institution.id,
        name: 'Fixture connector',
        clientId: randomUUID(),
        secretHash: 'unused',
        scopes: [scope],
        expiresAt: new Date(Date.now() + 60000),
        createdBy: b.owner.id,
      },
    })
    return {
      authorization:
        'Bearer ' +
        b.app.jwt.sign({
          userId: b.owner.id,
          token_type: 'integration',
          credentialId: c.id,
          institutionId: b.institution.id,
          credentialVersion: 1,
          scopes: [scope],
        }),
    }
  }
  const headers = await machine('claims:suggest')
  const propose = (h: Record<string, string>, key = 'line-1') =>
    b.app.inject({
      method: 'POST',
      url: B.base + '/suggest',
      headers: h,
      payload: {
        doi,
        bylineKey: key,
        personIdentifier: 'AUTHOR',
        notes: 'Verified external fixture ID',
      },
    })
  assert.equal((await propose(await machine('integrations:report'))).statusCode, 403)
  assert.equal((await propose(headers, 'unknown')).statusCode, 404)
  const offerId = ok(await propose(headers)).id
  assert.equal(ok(await propose(headers)).id, offerId)
  assert.equal(
    (
      await b.app.inject({
        method: 'POST',
        url: B.base + '/decisions',
        headers,
        payload: {
          items: [{ id: offerId, revision: 1, action: 'accept', notes: 'Not authorized' }],
        },
      })
    ).statusCode,
    403,
  )
  ok(await B.act(offerId, 1, 'accept', b.member.id))
  const redirectPaper = await A.paper(),
    redirected = ok(await A.offer(redirectPaper))
  ok(await A.act(redirected.id, 1, 'accept', a.member.id))
  const transfer = await a.post(
    A.base + '/decisions',
    {
      items: [
        {
          id: redirected.id,
          revision: 2,
          action: 'redirect',
          recipient: 'FINAL',
          notes: 'Signer verified; invite correct person',
        },
      ],
    },
    A.reviewer.id,
  )
  ok(transfer)
  assert.equal((await A.list('mine', A.librarian.id)).items[0].status, 'offered')
  assert.equal(
    await db.institution_paper_author_bindings.count({ where: { paperId: redirectPaper.paperId } }),
    0,
  )
  const postPublished = await B.paper()
  const initialFinal = await db.content_review_tasks.findFirstOrThrow({
    where: { step: { caseId: postPublished.caseId }, role: 'library_final' },
  })
  ok(
    await b.post(
      '/v1/reviews/tasks/' + initialFinal.id + '/decision',
      { decision: 'approve', versionId: postPublished.versionId, notes: 'Publish first' },
      B.librarian.id,
    ),
  )
  const afterPublish = ok(await B.offer(postPublished))
  ok(await B.act(afterPublish.id, 1, 'accept', b.member.id))
  const forward = (await B.list('mine', b.member.id)).items.find(
    (x: { id: string }) => x.id === afterPublish.id,
  )
  assert.equal(forward.status, 'forwarded')
  assert.equal(
    await db.institution_paper_author_bindings.count({ where: { paperId: postPublished.paperId } }),
    0,
  )
  const change = await db.content_review_changes.findUniqueOrThrow({
    where: { caseId: forward.changeCaseId },
  })
  const changeTask = await db.content_review_tasks.findFirstOrThrow({
    where: { step: { caseId: change.caseId }, role: 'library_final' },
  })
  ok(
    await b.post(
      '/v1/reviews/tasks/' + changeTask.id + '/decision',
      { decision: 'approve', versionId: change.id, notes: 'Verified author' },
      B.librarian.id,
    ),
  )
  assert.ok(await executeNextReviewChange(b.app))
  assert.equal(
    (await db.institution_output_candidates.findUniqueOrThrow({ where: { id: afterPublish.id } }))
      .status,
    'confirmed',
  )
  const fourth = await B.paper(),
    c1 = ok(await B.offer(fourth)),
    c2 = ok(await B.offer({ ...fourth, personId: B.r.id }))
  assert.equal((await B.act(c1.id, 1, 'accept', b.member.id)).statusCode, 409)
  ok(await B.act(c2.id, 1, 'decline', B.reviewer.id))
  ok(await B.act(c1.id, 1, 'accept', b.member.id))

  // A school may route students to a central office or to each verified publication unit.
  const source = await db.institution_directory_sources.findFirstOrThrow({
    where: { institutionId: a.institution.id },
  })
  ok(
    await a.post(A.base + '/policy', {
      revision: 1,
      notes: 'New routes for future submissions',
      policy: {
        enabled: true,
        campus: false,
        stages: [
          {
            space: 'unit',
            nodeId: A.node.id,
            label: 'Student office',
            codes: ['undergraduate'],
            waive: false,
          },
          {
            space: 'unit',
            nodeId: 'publication',
            label: 'Publication department',
            codes: ['doctoral_student'],
            waive: false,
          },
        ],
      },
    }),
  )
  const routed = await A.paper()
  assert.equal((await A.offer(routed)).statusCode, 409)
  const identity = async (code: string) =>
    db.institution_person_roles.create({
      data: {
        institutionId: a.institution.id,
        personId: A.author.id,
        sourceId: source.id,
        externalId: code,
        revision: 1,
        sequence: 1,
        code,
        status: 'active',
      },
    })
  const undergrad = await identity('undergraduate')
  const stageNodes = async (id: string) => {
    const { stages } = await db.institution_output_candidates.findUniqueOrThrow({ where: { id } })
    assert.ok(Array.isArray(stages))
    return stages.map((stage) => {
      assert.ok(stage && typeof stage === 'object' && 'nodeId' in stage)
      return stage.nodeId
    })
  }
  const fixedId = ok(await A.offer(routed)).id
  assert.deepEqual(await stageNodes(fixedId), [A.node.id])
  await db.institution_person_roles.update({
    where: { id: undergrad.id },
    data: { supersededAt: new Date() },
  })
  await identity('doctoral_student')
  const graduatePaper = await A.paper()
  assert.equal((await A.offer(graduatePaper)).statusCode, 409)
  const newDepartment = await db.institution_org_nodes.create({
    data: { institutionId: a.institution.id, name: 'Second department', key: 'second' },
  })
  const verifiedUnits = [A.node.id, newDepartment.id].sort()
  await db.content_review_participant_scopes.create({
    data: {
      caseId: graduatePaper.caseId,
      versionId: graduatePaper.versionId,
      personIds: [A.author.id],
      nodeIds: verifiedUnits,
      verifiedBy: a.owner.id,
      notes: 'Verified departments for this version',
    },
  })
  assert.deepEqual(await stageNodes(ok(await A.offer(graduatePaper)).id), verifiedUnits)
  assert.deepEqual(await stageNodes(fixedId), [A.node.id])

  // Paused cases are not actionable in the normal unit queue.
  ok(await A.act(fixedId, 1, 'accept', a.member.id))
  const inQueue = async (): Promise<boolean> =>
    (await A.list('queue', A.reviewer.id)).items.some((x: { id: string }) => x.id === fixedId)
  assert.ok(await inQueue())
  ok(await A.act(fixedId, 2, 'correct', a.member.id))
  assert.equal(await inQueue(), false)
  assert.equal((await A.act(fixedId, 3, 'approve', A.reviewer.id)).statusCode, 409)
  ok(await A.act(fixedId, 3, 'keepCorrection', a.owner.id))
  assert.ok(await inQueue())

  // Scoped institutional verification is not personal consent or a public byline binding.
  const bPos = await db.institution_org_positions.findFirstOrThrow({
    where: { institutionId: b.institution.id, nodeId: B.node.id },
  })
  await db.institution_org_appointments.create({
    data: {
      institutionId: b.institution.id,
      personId: B.author.id,
      positionId: bPos.id,
      key: 'busy-author',
    },
  })
  const setDelegate = (rev: number, verify: boolean, enabled = true) =>
    b.post(B.base + '/policy', {
      revision: rev,
      notes: 'Publish unit assignments',
      policy: {
        enabled,
        campus: true,
        site: true,
        stages: [],
        delegates: [{ personId: B.r.id, nodeId: B.node.id, verify }],
      },
    })
  ok(await setDelegate(1, false))
  const get = (url: string, user: string) =>
    b.app.inject({ url: B.base + url, headers: { authorization: 'Bearer ' + b.token(user) } })
  const scopedPaper = async () => {
    const w = await B.paper()
    await db.content_review_participant_scopes.create({
      data: {
        caseId: w.caseId,
        versionId: w.versionId,
        personIds: [B.author.id],
        nodeIds: [B.node.id],
        verifiedBy: b.owner.id,
        notes: 'Verified institutional submission unit',
      },
    })
    return w
  }
  const accessPaper = await scopedPaper()
  const assist = (
    w: typeof accessPaper,
    mode: string,
    user = B.reviewer.id,
    evidenceRef = 'SRC-42',
    nodeId = B.node.id,
  ) =>
    b.post(
      B.base + '/assist',
      {
        claimId: w.claimId,
        authorId: w.authorId,
        personIdentifier: 'AUTHOR',
        nodeId,
        notes: 'Checked campus source',
        mode,
        ...(evidenceRef ? { evidenceRef } : {}),
      },
      user,
    )
  assert.equal((await assist(accessPaper, 'verify')).statusCode, 403)
  assert.equal((await assist(accessPaper, 'recommend', b.member.id)).statusCode, 403)
  assert.equal(
    (await assist(accessPaper, 'recommend', B.reviewer.id, 'SRC-42', A.node.id)).statusCode,
    403,
  )
  assert.equal((await assist(await B.paper(), 'recommend')).statusCode, 404)
  const invited = ok(await assist(accessPaper, 'recommend'))
  ok(
    await b.post(
      B.base + '/decisions',
      { items: [{ id: invited.id, revision: 1, action: 'decline' }] },
      b.member.id,
    ),
  )
  ok(await setDelegate(2, true))
  assert.equal((await assist(accessPaper, 'verify')).statusCode, 409)
  const busyWork = await scopedPaper()
  assert.equal((await assist(busyWork, 'verify', B.reviewer.id, '')).statusCode, 400)
  const busyRecord = ok(await assist(busyWork, 'verify'))
  assert.equal(ok(await assist(busyWork, 'verify')).id, busyRecord.id)
  const counts = async () => ok(await get('/unit-ledger?nodeId=' + B.node.id, B.reviewer.id)).total
  assert.equal(await counts(), 1)
  assert.equal(ok(await get('/inbox-summary', b.member.id)).verified, 1)
  const mine = async (id: string) =>
    (await B.list('mine', b.member.id)).items.find((x: { id: string }) => x.id === id)
  assert.equal((await mine(busyRecord.id)).status, 'unit_verified')
  assert.equal((await mine(busyRecord.id)).personal, 'offered')
  assert.equal(
    await db.institution_paper_author_bindings.count({ where: { paperId: busyWork.paperId } }),
    0,
  )
  assert.equal((await get('/unit-ledger', B.reviewer.id)).statusCode, 403)
  assert.equal((await B.act(busyRecord.id, 1, 'correct', B.reviewer.id)).statusCode, 403)
  ok(await B.act(busyRecord.id, 1, 'correct', b.member.id))
  assert.equal(await counts(), 0)
  const reviewerRole = (await db.users.findUniqueOrThrow({ where: { id: B.reviewer.id } }))
    .platform_role
  await db.users.update({ where: { id: B.reviewer.id }, data: { platform_role: 'platform_admin' } })
  assert.equal((await B.act(busyRecord.id, 2, 'keepCorrection', B.reviewer.id)).statusCode, 403)
  await db.users.update({ where: { id: B.reviewer.id }, data: { platform_role: reviewerRole } })
  ok(await B.act(busyRecord.id, 2, 'keepCorrection', b.owner.id))
  assert.equal((await mine(busyRecord.id)).correction, 'upheld')
  assert.equal(await counts(), 1)
  ok(await B.act(busyRecord.id, 3, 'accept', b.member.id))
  assert.equal(await counts(), 1)
  assert.equal(
    await db.institution_paper_author_bindings.count({ where: { paperId: busyWork.paperId } }),
    1,
  )
  const queueEntry = await db.content_review_tasks.findFirstOrThrow({
    where: { step: { caseId: busyWork.caseId }, role: 'library_final' },
  })
  ok(
    await b.post(
      '/v1/reviews/tasks/' + queueEntry.id + '/decision',
      { decision: 'approve', versionId: busyWork.versionId, notes: 'Publish fixture' },
      B.librarian.id,
    ),
  )
  ok(await B.act(busyRecord.id, 4, 'correct', b.member.id))
  const referral = await mine(busyRecord.id)
  assert.equal(referral.correction, 'formal')
  assert.equal(
    await db.institution_paper_author_bindings.count({ where: { paperId: busyWork.paperId } }),
    1,
  )
  const removalChange = await db.content_review_changes.findUniqueOrThrow({
    where: { caseId: referral.changeCaseId },
  })
  const unbindTask = await db.content_review_tasks.findFirstOrThrow({
    where: { step: { caseId: removalChange.caseId }, role: 'library_final' },
  })
  ok(
    await b.post(
      '/v1/reviews/tasks/' + unbindTask.id + '/decision',
      {
        decision: 'approve',
        versionId: removalChange.id,
        notes: 'Independently verified the objection',
      },
      B.librarian.id,
    ),
  )
  assert.ok(await executeNextReviewChange(b.app))
  assert.equal((await mine(busyRecord.id)).correction, 'removed')
  assert.equal(await counts(), 0)
  assert.equal(
    await db.institution_paper_author_bindings.count({ where: { paperId: busyWork.paperId } }),
    0,
  )
  assert.equal(
    (await db.content_review_cases.findUniqueOrThrow({ where: { id: busyWork.caseId } })).status,
    'approved',
  )
  const disabledWork = await scopedPaper(),
    lastClaim = ok(await assist(disabledWork, 'verify'))
  ok(await setDelegate(3, true, false))
  assert.equal((await assist(disabledWork, 'recommend')).statusCode, 403)
  ok(await B.act(lastClaim.id, 1, 'correct', b.member.id))
  ok(await B.act(lastClaim.id, 2, 'removeCorrection', b.owner.id))
  assert.equal((await mine(lastClaim.id)).status, 'corrected')

  assert.equal(
    (
      await b.app.inject({
        url: B.base + '?scope=corrections',
        headers: { authorization: 'Bearer ' + b.token(B.reviewer.id) },
      })
    ).statusCode,
    403,
  )
  ok(await setDelegate(4, true))
  const currentPaper = await scopedPaper(),
    activeEntry = ok(await assist(currentPaper, 'verify'))
  const scopedLookup = ok(
    await get('/unit-materials?q=Synthetic&nodeId=' + B.node.id, B.reviewer.id),
  )
  assert.ok(scopedLookup.some((r: { claimId: string }) => r.claimId === currentPaper.claimId))
  assert.equal(
    (await get('/unit-materials?q=Synthetic&nodeId=' + A.node.id, B.reviewer.id)).statusCode,
    403,
  )
  assert.equal(await counts(), 1)
  await db.papers.update({
    where: { id: currentPaper.paperId },
    data: { title: 'Revised material - verify the new version' },
  })
  assert.equal(await counts(), 0)
  assert.equal((await B.act(activeEntry.id, 1, 'accept', b.member.id)).statusCode, 409)
  ok(await B.act(activeEntry.id, 1, 'correct', b.member.id))
  assert.ok(
    (await B.list('corrections', b.owner.id)).items.some(
      (r: { id: string }) => r.id === activeEntry.id,
    ),
  )
  // A busy author need not sign in, or even have an account, for an institutional entry.
  const offline = await db.institution_people.create({
    data: {
      institutionId: b.institution.id,
      key: 'OFFLINE',
      internalId: 'OFFLINE',
      normalizedInternalId: 'offline',
      name: 'Offline researcher',
    },
  })
  await db.institution_org_appointments.create({
    data: {
      institutionId: b.institution.id,
      personId: offline.id,
      positionId: bPos.id,
      key: 'offline-author',
    },
  })
  const unattended = await scopedPaper()
  const offlineId = ok(
    await b.post(
      B.base + '/assist',
      {
        claimId: unattended.claimId,
        authorId: unattended.authorId,
        nodeId: B.node.id,
        personIdentifier: 'OFFLINE',
        mode: 'verify',
        notes: 'Official unit record',
        evidenceRef: 'REG-27',
      },
      B.reviewer.id,
    ),
  ).id
  assert.equal(
    (await db.institution_people.findUniqueOrThrow({ where: { id: offline.id } })).userId,
    null,
  )
  assert.equal(
    await db.institution_paper_author_bindings.count({ where: { paperId: unattended.paperId } }),
    0,
  )
  const coauthor = await db.authors.create({
    data: { name: 'Second signatory', createdAt: new Date(), updatedAt: new Date() },
  })
  await db.paper_authors.create({
    data: { paperId: unattended.paperId, authorId: coauthor.id, order: 2 },
  })
  ok(
    await b.post(
      B.base + '/assist',
      {
        claimId: unattended.claimId,
        authorId: coauthor.id,
        nodeId: B.node.id,
        personIdentifier: 'AUTHOR',
        mode: 'verify',
        notes: 'Independently verified second person',
        evidenceRef: 'REG-28',
      },
      B.reviewer.id,
    ),
  )
  assert.equal(await counts(), 1)
  const firstLogin = await b.user('later-linked-author')
  await db.institution_people.update({ where: { id: offline.id }, data: { userId: firstLogin.id } })
  assert.ok(
    (await B.list('mine', firstLogin.id)).items.some(
      (x: { id: string; status: string }) => x.id === offlineId && x.status === 'unit_verified',
    ),
  )
  // Objection filed while a formal binding is pending must also stop its execution.
  const waiting = await scopedPaper()
  const publishTask = await db.content_review_tasks.findFirstOrThrow({
    where: { step: { caseId: waiting.caseId }, role: 'library_final' },
  })
  ok(
    await b.post(
      '/v1/reviews/tasks/' + publishTask.id + '/decision',
      { decision: 'approve', versionId: waiting.versionId, notes: 'Published fixture' },
      B.librarian.id,
    ),
  )
  const pendingId = ok(await B.offer(waiting)).id
  ok(await B.act(pendingId, 1, 'accept', b.member.id))
  const proposed = await mine(pendingId)
  assert.equal(proposed.status, 'forwarded')
  ok(await B.act(pendingId, 2, 'correct', b.member.id))
  const pendingBind = await db.content_review_changes.findUniqueOrThrow({
    where: { caseId: proposed.changeCaseId },
  })
  const bindingTask = await db.content_review_tasks.findFirstOrThrow({
    where: { step: { caseId: pendingBind.caseId }, role: 'library_final' },
  })
  ok(
    await b.post(
      '/v1/reviews/tasks/' + bindingTask.id + '/decision',
      { decision: 'approve', versionId: pendingBind.id, notes: 'Independent approval' },
      B.librarian.id,
    ),
  )
  assert.ok(await executeNextReviewChange(b.app))
  assert.equal(
    (await db.content_review_changes.findUniqueOrThrow({ where: { id: pendingBind.id } })).status,
    'failed',
  )
  assert.equal(
    await db.institution_paper_author_bindings.count({ where: { paperId: waiting.paperId } }),
    0,
  )
  ok(await B.act(pendingId, 3, 'removeCorrection', b.owner.id))
  // Disabling an appointment invalidates the existing grant, including when a new appointment is created.
  const oldAppointment = await db.institution_org_appointments.findFirstOrThrow({
    where: { institutionId: b.institution.id, personId: B.r.id },
  })
  await db.institution_org_appointments.update({
    where: { id: oldAppointment.id },
    data: { status: 'ended' },
  })
  await db.institution_org_appointments.create({
    data: {
      institutionId: b.institution.id,
      personId: B.r.id,
      positionId: bPos.id,
      key: 'new-delegate-term',
    },
  })
  assert.equal((await get('/unit-ledger?nodeId=' + B.node.id, B.reviewer.id)).statusCode, 403)
  assert.deepEqual(ok(await get('/delegation', B.reviewer.id)), [])
}
