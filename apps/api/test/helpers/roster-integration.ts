import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { indexedName } from '../../src/utils/scholar-pinyin'
import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '../../prisma/generated/client'

export const exerciseRoster = async (
  app: FastifyInstance,
  db: PrismaClient,
  inst: string,
): Promise<void> => {
  const base = '/v1/institutions/directory-example/roster'
  const foreign = await db.institutions.findUniqueOrThrow({ where: { slug: 'directory-other' } })
  const account = async (role: string, institutionId = inst): Promise<string> => {
    const username = randomUUID()
    const user = await db.users.create({
      data: { name: 'Roster fixture', username, email: username + '@example.invalid' },
    })
    await db.institution_memberships.create({ data: { institutionId, userId: user.id, role } })
    return user.id
  }
  const admin = await account('admin'),
    reader = await account('member'),
    outsider = await account('owner', foreign.id)
  const headers = (u: string) => ({
    authorization: 'Bearer ' + app.jwt.sign({ userId: u, token_type: 'access' }),
  })
  const get = (url: string, u?: string) => app.inject({ url, headers: u ? headers(u) : {} })
  const post = (path: string, payload: object, u = admin) =>
    app.inject({ url: base + path, method: 'POST', headers: headers(u), payload })
  const person = async (institutionId = inst, name = 'Example doctoral author') => {
    const key = randomUUID()
    return db.institution_people.create({
      data: {
        institutionId,
        key,
        internalId: key,
        normalizedInternalId: key,
        ...indexedName(name),
        personnel_category: 'postgraduate',
      },
    })
  }
  const author = await person(),
    other = await person(inst, '曾明'),
    outside = await person(foreign.id)
  const by = await db.authors.create({
    data: { name: author.name, createdAt: new Date(), updatedAt: new Date() },
  })
  for (const status of ['approved', 'draft']) {
    const paper = await db.papers.create({
      data: { title: status + ' paper', createdAt: new Date(), updatedAt: new Date() },
    })
    const claim = randomUUID()
    const c = await db.content_review_cases.create({
      data: {
        institutionId: inst,
        status,
        content_type: 'paper',
        subjectId: claim,
        submittedBy: admin,
      },
    })
    await db.paper_claims.create({
      data: {
        id: claim,
        institutionId: inst,
        paperId: paper.id,
        reviewCaseId: c.id,
        submittedBy: admin,
      },
    })
    await db.paper_authors.create({ data: { paperId: paper.id, authorId: by.id, order: 1 } })
    await db.institution_paper_author_bindings.create({
      data: {
        institutionId: inst,
        paperId: paper.id,
        authorId: by.id,
        personId: author.id,
        boundBy: admin,
      },
    })
  }
  const raw = '/v1/scholars/directory/people/' + author.id
  assert.equal((await get(base)).statusCode, 401)
  assert.equal((await get(base, reader)).statusCode, 403)
  assert.equal((await get(base, outsider)).statusCode, 403)
  assert.equal((await get(raw)).statusCode, 404)
  const status = await get(base + '?q=doctoral&hasWorks=true&listed=false', admin)
  assert.equal(status.statusCode, 200, status.body)
  assert.equal(status.json().data.total, 1)
  assert.equal(status.json().data.items[0].works, 1)
  const before = await db.institution_people.findUniqueOrThrow({ where: { id: author.id } })
  const policy = {
    audience: 'authenticated',
    keepProfiles: true,
    groups: [
      {
        key: 'students',
        zh: '研究生',
        en: 'Graduate student',
        codes: ['postgraduate'],
        mode: 'works',
      },
    ],
  }
  const change = { kind: 'policy', policy, expectedRevision: 0 }
  const preview = await post('/preview', change)
  assert.equal(preview.statusCode, 200, preview.body)
  assert.equal(preview.json().data.added, 1)
  assert.equal((await get(raw, reader)).statusCode, 404)
  const use = async (c: object) => {
    const pre = await post('/preview', c)
    assert.equal(pre.statusCode, 200, pre.body)
    const saved = await post('/apply', { change: c, token: pre.json().data.token })
    assert.equal(saved.statusCode, 200, saved.body)
    return saved.json().data
  }
  await use(change)
  assert.equal((await get(raw)).statusCode, 404)
  const visible = await get(raw, reader)
  assert.equal(visible.statusCode, 200, visible.body)
  assert.equal(visible.json().data.total, 1)
  assert.equal(visible.json().data.papers[0].title, 'approved paper')
  assert.ok(!visible.body.includes('draft paper'))
  const dir = '/v1/scholars/directory?group=students'
  assert.equal((await get(dir)).json().data.total, 0)
  assert.equal((await get(dir)).json().data.facets.groups.length, 0)
  assert.equal((await get(dir, reader)).json().data.items[0].personProfile, true)
  const byReading = dir + '&q=zengming&letter=Z'
  assert.equal((await get(byReading, reader)).json().data.total, 0)
  assert.equal((await get(byReading)).json().data.total, 0)
  assert.equal((await get('/v1/scholars/directory/people/' + other.id, reader)).statusCode, 404)
  const selection = (ids: string[], mode: string) => ({ kind: 'selection', target: { ids }, mode })
  assert.equal((await post('/preview', selection([outside.id], 'include'))).statusCode, 400)
  const batch = {
    kind: 'selection',
    mode: 'exclude',
    target: { filter: { code: 'postgraduate', hasWorks: true } },
  }
  const stale = await post('/preview', batch)
  await use(selection([other.id], 'queue'))
  assert.equal((await get(base + '?queued=true', admin)).json().data.total, 1)
  assert.equal((await get('/v1/scholars/directory/people/' + other.id, reader)).statusCode, 404)
  assert.equal(
    (await post('/apply', { change: batch, token: stale.json().data.token })).statusCode,
    409,
  )
  assert.equal((await use(batch)).removed, 1)
  assert.equal((await get(raw, reader)).statusCode, 404)
  assert.equal((await use(selection([author.id], 'auto'))).added, 1)
  const audit = await get(base + '/events', admin)
  assert.equal(audit.json().data.length, 4)
  assert.deepEqual(
    await db.institution_people.findUniqueOrThrow({ where: { id: author.id } }),
    before,
  )
  // A changed selection also invalidates the preview when no administrator touched the policy.
  const filterSelection = {
    kind: 'selection',
    mode: 'queue',
    target: { filter: { q: 'Example doctoral author' } },
  }
  const original = await post('/preview', filterSelection)
  await person()
  assert.equal(
    (await post('/apply', { change: filterSelection, token: original.json().data.token }))
      .statusCode,
    409,
  )
  assert.equal((await get(base + '/events', admin)).json().data.length, 4)
  // Withdrawing the confirmed authorship immediately unlists the rule-only profile.
  await db.paper_authors.deleteMany({ where: { authorId: by.id } })
  assert.equal((await get(raw, reader)).statusCode, 404)
  assert.equal((await get(dir, reader)).json().data.total, 0)
  await use(selection([other.id], 'include'))
  assert.equal((await get(byReading)).json().data.total, 0)
  const pinyinResult = (await get(byReading, reader)).json().data
  assert.equal(pinyinResult.total, 1)
  assert.equal(pinyinResult.items[0].id, other.id)
  assert.equal(pinyinResult.items[0].personProfile, true)
  assert.equal((await get(dir + '&q=zm', reader)).json().data.items[0].id, other.id)
  assert.equal(before.scholarId, null)
  assert.equal(before.userId, null)
}
