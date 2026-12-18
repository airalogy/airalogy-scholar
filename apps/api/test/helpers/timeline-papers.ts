import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '../../prisma/generated/client'
import { applyScholarImportItem } from '../../src/routes/v1/institutions/service.scholars'
import { searchScholarEmbeddingsByVector } from '../../src/ai/modes/scholar-recommendation'
import { loadTimelineInputs } from '../../src/utils/timeline-papers'
import { loadScholarTimelineSnapshots } from '../../src/utils/scholarResearchPeriod'
import { resolveScholarPaperIds } from '../../src/utils/scholar-paper-links'

export const exerciseTimelinePapers = async (
  app: FastifyInstance,
  db: PrismaClient,
  institutionId: string,
  scholarId: string,
): Promise<void> => {
  const username = randomUUID()
  const admin = await db.users.create({
    data: {
      name: 'Fixture',
      username,
      email: username + '@example.invalid',
      platform_role: 'platform_admin',
    },
  })
  const foreign = await db.institutions.findUniqueOrThrow({ where: { slug: 'directory-other' } })
  const create = async (doi: string | null, institution = institutionId, link = true) => {
    const paper = await db.papers.create({
      data: {
        title: 'Same title',
        doi,
        normalized_doi: doi,
        publish_year: 2022,
        paper_type: 0,
        journal_name: 'Example Journal',
        volume: '21',
        issue: '4',
        article_number: 'e1',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    })
    const claim = randomUUID()
    const review = await db.content_review_cases.create({
      data: {
        institutionId: institution,
        content_type: 'paper',
        subjectId: claim,
        submittedBy: admin.id,
        status: 'approved',
      },
    })
    await db.paper_claims.create({
      data: {
        id: claim,
        paperId: paper.id,
        institutionId: institution,
        submittedBy: admin.id,
        reviewCaseId: review.id,
      },
    })
    if (link) await db.scholar_papers.create({ data: { scholarId, paperId: paper.id } })
    return { id: paper.id, review: review.id, claim }
  }
  const first = await create(null)
  const second = await create('10.1000/demo', institutionId, false)
  const outside = await create(null, foreign.id)
  const unrelated = await create(null, institutionId, false)
  const member = await db.institution_people.findFirstOrThrow({
    where: { scholarId, institutionId },
  })
  const authorIds = [randomUUID(), randomUUID()]
  await db.authors.createMany({
    data: authorIds.map((id) => ({
      id,
      name: 'Same Name',
      email: id + '@example.invalid',
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  })
  await db.paper_authors.createMany({
    data: [
      {
        paperId: first.id,
        authorId: authorIds[1],
        order: 2,
        order_verified: true,
        display_name: 'Printed Name',
      },
      { paperId: first.id, authorId: authorIds[0], order: 1, order_verified: true },
      { paperId: second.id, authorId: authorIds[0], order: 1, display_name: 'Archived byline' },
      { paperId: outside.id, authorId: authorIds[0], order: 1 },
    ],
  })
  await db.papers.update({ where: { id: first.id }, data: { authors_complete: true } })
  const headers = {
    authorization: 'Bearer ' + app.jwt.sign({ userId: admin.id, token_type: 'access' }),
  }
  const bind = async (paperId: string, authorId: string) =>
    db.institution_paper_author_bindings.create({
      data: { authorId, personId: member.id, institutionId, paperId, boundBy: admin.id },
    })
  const list = async (authenticated = true) => {
    const res = await app.inject({
      url: '/papers?scope=public&scholar_id=' + scholarId,
      headers: authenticated ? headers : {},
    })
    assert.equal(res.statusCode, 200, res.body)
    const body = res.json()
    assert.equal(body.total, body.items.length)
    return body.items as { id: string; authors: { scholar_id?: string; id: string }[] }[]
  }
  // Neither a legacy link nor an approved claim belonging to another tenant is sufficient.
  await bind(outside.id, authorIds[0])
  assert.deepEqual(await list(), [])
  const binding = await bind(first.id, authorIds[1])
  const listed = await list()
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, first.id)
  assert.equal(listed[0].authors.find((a) => a.scholar_id === scholarId)?.id, authorIds[1])
  const policy = { audience: 'authenticated', keepProfiles: true, groups: [] }
  await db.institution_roster_settings.upsert({
    where: { institutionId },
    create: { institutionId, policy },
    update: { policy },
  })
  assert.deepEqual(await list(false), [])
  const candidate = await db.institution_output_candidates.create({
    data: {
      institutionId,
      claimId: first.claim,
      authorId: authorIds[1],
      personId: member.id,
      material: 'example',
      source: 'test',
      stages: [],
      history: [],
      campus: false,
      policyRevision: 1,
      status: 'confirmed',
      hidden: true,
    },
  })
  const where = { id: candidate.id }
  assert.deepEqual(await list(), [])
  await db.institution_output_candidates.update({
    where,
    data: { hidden: false, correction: 'open' },
  })
  assert.deepEqual(await list(), [])
  await db.institution_output_candidates.update({ where, data: { correction: 'upheld' } })
  assert.equal((await list()).length, 1)
  await db.institution_output_candidates.update({ where, data: { status: 'disputed' } })
  assert.deepEqual(await list(), [])
  await db.institution_output_candidates.delete({ where })
  await db.institution_people.update({
    where: { id: member.id },
    data: { manually_suspended: true },
  })
  assert.deepEqual(await list(), [])
  await db.institution_people.update({
    where: { id: member.id },
    data: { manually_suspended: false },
  })
  await bind(second.id, authorIds[0])
  assert.equal((await list()).length, 2)
  const ids = [second.id, first.id]
  await db.user_bookmarks.createMany({
    data: ids.map((paperId) => ({ userId: admin.id, paperId, createdAt: new Date() })),
  })
  const bookmarks = async (params: string) =>
    app.inject({
      url: '/bookmarks?' + params,
      headers: {
        authorization: 'Bearer ' + app.jwt.sign({ userId: admin.id, token_type: 'access' }),
      },
    })
  const subset = (await bookmarks('paperIds=' + first.id)).json()
  assert.equal(subset.total, 1)
  assert.equal(subset.items[0].paperId, first.id)
  assert.equal((await bookmarks('paperIds=' + ids.join('&paperIds='))).json().total, 2)
  assert.equal((await bookmarks('paperIds=invalid')).statusCode, 400)
  assert.equal((await bookmarks('')).json().total, 2)
  assert.deepEqual(await resolveScholarPaperIds(db, institutionId, { paper_ids: ids }), ids)
  await assert.rejects(resolveScholarPaperIds(db, institutionId, { paper_ids: [outside.id] }))
  await assert.rejects(
    resolveScholarPaperIds(db, institutionId, { paper_ids: ids, paper_dois: [] }),
  )
  const url = '/scholars/' + scholarId
  const save = async (source_papers: object[]) =>
    app.inject({
      method: 'PUT',
      url,
      headers: {
        authorization: 'Bearer ' + app.jwt.sign({ userId: admin.id, token_type: 'access' }),
      },
      payload: {
        research_timeline: [
          {
            period_start_year: 2020,
            period_end_year: 2024,
            focus_summary: 'Original summary',
            source_papers,
          },
        ],
      },
    })
  const original = await save([
    { paper_id: first.id },
    { doi: '10.1000/DEMO', title: 'Snapshot', year: 2022 },
    { title: 'Same title', year: 2022 },
  ])
  assert.equal(original.statusCode, 200, original.body)
  assert.deepEqual((await app.inject(url)).json().research_timeline[0].source_papers, [])
  const read = async () => {
    const result = await app.inject({ url, headers })
    assert.equal(result.statusCode, 200, result.body)
    const period = result.json().research_timeline[0]
    assert.equal(period.focus_summary, 'Original summary')
    assert.equal(period.paper_count, period.source_papers.length)
    return period.source_papers
  }
  assert.deepEqual(
    (await read()).map((item: { paper_id: string }) => item.paper_id),
    [first.id, second.id],
  )
  for (const refs of [
    [{ paper_id: outside.id }],
    [{ paper_id: unrelated.id }],
    [{ paper_id: first.id, doi: '10.1000/demo' }],
    [{ paper_id: first.id }, { paper_id: first.id }],
  ]) {
    const result = await save(refs)
    assert.equal(result.statusCode, 400, result.body)
  }
  await db.papers.update({
    where: { id: first.id },
    data: { title: 'Revised', publish_year: 2023 },
  })
  await db.content_review_cases.update({
    where: { id: second.review },
    data: { status: 'archived' },
  })
  assert.equal((await save([{ paper_id: second.id }])).statusCode, 400)
  const generation = await db.scholar_research_timeline_generations.findFirstOrThrow({
    where: { scholar_id: scholarId, status: 'published' },
  })
  await db.scholar_research_timeline_issues.createMany({
    data: ids.map((paper_id) => ({
      generation_id: generation.id,
      paper_id,
      issue_type: 'year_conflict',
      message: 'Check year',
    })),
  })
  const preview = await app.inject({
    url: '/v1' + url + '/research-timeline/generations/' + generation.id,
    headers: {
      authorization: 'Bearer ' + app.jwt.sign({ userId: admin.id, token_type: 'access' }),
    },
  })
  assert.equal(preview.statusCode, 200, preview.body)
  assert.ok(!preview.body.includes('Archived byline'))
  assert.ok(!preview.body.includes('@example.invalid'))
  assert.ok(!preview.body.includes(second.id))
  assert.ok(!preview.body.includes('10.1000/demo'))
  assert.equal(preview.json().data.periods[0].source_papers[0].paper_id, first.id)
  assert.ok(preview.json().data.issues.some((row: { paperId: string }) => row.paperId === first.id))
  const visible = await read()
  assert.equal(visible.length, 1)
  assert.equal(visible[0].title, 'Revised')
  assert.equal(visible[0].year, 2023)
  assert.equal(visible[0].publish_year, 2023)
  assert.equal(visible[0].authors_complete, true)
  assert.deepEqual(visible[0].authors, [
    { id: authorIds[0], name: 'Same Name', order: 1, order_verified: true, email: null },
    {
      id: authorIds[1],
      name: 'Printed Name',
      order: 2,
      order_verified: true,
      email: null,
      scholar_id: scholarId,
    },
  ])
  assert.deepEqual(preview.json().data.periods[0].source_papers[0].authors, visible[0].authors)
  assert.equal(visible[0].journal_name, 'Example Journal')
  assert.equal(visible[0].article_number, 'e1')
  assert.deepEqual(
    (await loadTimelineInputs(db, institutionId, scholarId)).map((p) => p.id),
    [first.id],
  )
  // The index is only a retrieval signal. Its legacy text and names must not be served.
  for (const paper of [first, first, second, outside, unrelated]) {
    await db.$executeRaw`INSERT INTO scholar_embeddings
      (paper_id, title, scholar_names, embedding)
      VALUES (${paper.id}::uuid, 'Old title', ARRAY['Old name'], '[1,0]'::vector)`
  }
  const recommendations = await searchScholarEmbeddingsByVector(app, [1, 0])
  assert.deepEqual(
    recommendations.map((row) => row.paperId),
    [first.id],
  )
  assert.equal(recommendations[0].title, 'Revised')
  assert.deepEqual(recommendations[0].scholarIds, [scholarId])
  assert.ok(!recommendations[0].scholarNames.includes('Old name'))
  await db.scholar_papers.deleteMany({ where: { paperId: first.id, scholarId } })
  assert.equal((await list()).length, 1)
  assert.equal((await read()).length, 1)
  await db.institution_paper_author_bindings.delete({ where: { id: binding.id } })
  assert.deepEqual(await list(), [])
  assert.deepEqual(await loadTimelineInputs(db, institutionId, scholarId), [])
  assert.deepEqual(await searchScholarEmbeddingsByVector(app, [1, 0]), [])
  assert.deepEqual(await read(), [])
  const snapshot = (await loadScholarTimelineSnapshots(db, [scholarId])).get(scholarId)![0]
    .source_papers
  assert.equal(snapshot.length, 3)
  assert.equal(snapshot[0].title, 'Same title')
  assert.equal(snapshot[2].paper_id, null)
  const row = {
    external_id: 'DEMO-' + scholarId,
    name: 'Alice',
    paper_ids: [first.id, unrelated.id],
    research_timeline: [
      {
        period_start_year: 2020,
        period_end_year: 2024,
        focus_summary: 'Imported summary',
        source_papers: [{ paper_id: unrelated.id }],
      },
    ],
  }
  assert.equal((await applyScholarImportItem(app, institutionId, row)).action, 'updated')
  assert.equal((await applyScholarImportItem(app, institutionId, row)).action, 'unchanged')
  assert.deepEqual(
    (await app.inject({ url, headers })).json().research_timeline[0].source_papers,
    [],
  )
  const key = '10.1000/demo'
  await db.paper_identifiers.create({
    data: {
      paperId: unrelated.id,
      scheme: 'doi',
      value: key,
      normalized_value: key,
      source: 'test',
    },
  })
  await assert.rejects(
    resolveScholarPaperIds(db, institutionId, { paper_dois: [key] }),
    /Conflicting DOI/,
  )
}
