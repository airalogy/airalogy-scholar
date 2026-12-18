import assert from 'node:assert/strict'
import bookmarkRoutes from '../src/routes/bookmarks'
import scholarRoutes from '../src/routes/scholars'
import { exerciseTimelinePapers } from './helpers/timeline-papers'
import { exerciseRoster } from './helpers/roster-integration'
import { backfillDirectoryPinyin } from '../src/directory/backfill-pinyin'
import { exerciseAccess } from './helpers/resource-access'
import { after, before, describe, test } from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance } from 'fastify'
import sensible from '@fastify/sensible'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient, type Prisma } from '../prisma/generated/client'
import jwtPlugin from '../src/plugins/global/jwt'
import { exchangeIntegrationToken } from '../src/routes/auth/service.integration'
import type { ProfileData } from '../src/routes/v1/scholars/profile.schema'
import type { ScholarImportItem } from '../src/routes/v1/institutions/schema'
import { getScholarFacets } from '../src/routes/v1/scholars/service.facets'
import { getScholar, listScholars } from '../src/routes/scholars/service'
import { applyScholarImportItem } from '../src/routes/v1/institutions/service.scholars'
import institutionRoutes from '../src/routes/institutions'
import v1Institutions from '../src/routes/v1/institutions'
import paperRoutes from '../src/routes/papers'
import thesisRoutes from '../src/routes/v1/theses'
import { getPreviewUrl } from '../src/routes/files/service'
import directoryRoutes from '../src/routes/v1/scholars'
import type { ScholarDirectoryData } from '../src/routes/v1/scholars/schema.directory'
import type { DeploymentRuntimeConfig } from '../src/utils/deployment'

const databaseUrl = process.env.SCHOLAR_DIRECTORY_TEST_DATABASE_URL
const schema = `scholar_directory_test_${randomBytes(8).toString('hex')}`
const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let prisma: PrismaClient
let app: FastifyInstance
let institutionId: string
let collegeId: string
let departmentId: string
let legacyId: string
let subjectId: string
let childSubjectId: string
let foreignSubjectId: string
let aliceId: string
let privateNodeId: string
const ids: string[] = []
let initialSnapshot: string

const executeSql = (sql: string): void => {
  execFileSync('pnpm', ['exec', 'prisma', 'db', 'execute', '--stdin'], {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    input: sql,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
}
const snapshot = async (): Promise<string> =>
  JSON.stringify(
    await prisma.$queryRaw`
  SELECT jsonb_build_object(
    'scholars', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM scholars t),
    'people', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM institution_people t),
    'identifiers', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM institution_person_identifiers t),
    'appointments', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM institution_org_appointments t),
    'memberships', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM institution_memberships t),
    'users', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM users t),
    'nodes', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM institution_org_nodes t),
    'edges', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM institution_org_edges t)
  ) AS data
`,
  )
const directory = async (
  query: Record<string, string | number> = {},
): Promise<ScholarDirectoryData> => {
  const params = new URLSearchParams(
    Object.entries(query).map(([key, value]) => [key, String(value)]),
  )
  const response = await app.inject(`/v1/scholars/directory?${params}`)
  assert.equal(response.statusCode, 200, response.body)
  return response.json().data as ScholarDirectoryData
}

describe('scholar directory isolated PostgreSQL integration', { skip: !databaseUrl }, () => {
  before(async () => {
    assert.ok(databaseUrl)
    assert.ok(
      ['localhost', '127.0.0.1', '::1', '[::1]', 'postgres'].includes(
        new URL(databaseUrl).hostname,
      ),
      'Use a local test database only',
    )
    const migrations = path.join(apiRoot, 'prisma/migrations')
    const sql = readdirSync(migrations, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .map((name) => readFileSync(path.join(migrations, name, 'migration.sql'), 'utf8'))
      .join('\n')
    executeSql(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}", public;\n${sql}`)
    const url = new URL(databaseUrl)
    url.searchParams.set('schema', schema)
    url.searchParams.set('options', `-c search_path=${schema},public`)
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
    })
    const [connection] = await prisma.$queryRaw<
      Array<{ schema: string }>
    >`SELECT current_schema() AS schema`
    assert.equal(connection.schema, schema)
    const institution = await prisma.institutions.create({
      data: { name: '示例研究大学', slug: 'directory-example' },
    })
    institutionId = institution.id
    const foreign = await prisma.institutions.create({
      data: { name: '另一示例大学', slug: 'directory-other' },
    })
    const source = await prisma.institution_directory_sources.create({
      data: { institutionId, key: 'example', name: 'Fictional source' },
    })
    const createNode = async (
      key: string,
      name: string,
      node_type: string,
      synced = true,
    ): Promise<string> =>
      (
        await prisma.institution_org_nodes.create({
          data: {
            institutionId,
            key,
            name,
            node_type,
            directorySourceId: synced ? source.id : null,
          },
        })
      ).id
    collegeId = await createNode('college', '示例理学院', 'college')
    departmentId = await createNode('department', '示例物理系', 'department')
    await createNode('music', '示例音乐系', 'department')
    legacyId = await createNode('legacy', '示例研究院', 'institute', false)
    const legacyChild = await createNode('legacy-child', '示例研究中心', 'center', false)
    await createNode('duplicate-a', '同名单位', 'college')
    await createNode('duplicate-b', '同名单位', 'department')
    await createNode('custom', '示例自定义单位', 'custom')
    privateNodeId = await createNode('internal', 'PRIVATE-COMMITTEE', 'unit')
    await prisma.institution_org_edges.createMany({
      data: [
        { institutionId, fromNodeId: collegeId, toNodeId: departmentId, edge_type: 'hierarchy' },
        { institutionId, fromNodeId: legacyChild, toNodeId: legacyId, edge_type: 'hierarchy' },
      ],
    })
    subjectId = (
      await prisma.academic_subjects.create({
        data: {
          id: 'abcdef01-2345-4678-9abc-def012345678',
          code: 'fixture-science',
          nameZh: '示例科学',
          nameEn: 'Example science',
          institutionId,
        },
      })
    ).id
    childSubjectId = (
      await prisma.academic_subjects.create({
        data: {
          id: 'fedcba98-7654-4321-8fed-cba987654321',
          code: 'fixture-physics',
          nameZh: '示例物理学',
          nameEn: 'Example physics',
          parentId: subjectId,
          institutionId,
        },
      })
    ).id
    foreignSubjectId = (
      await prisma.academic_subjects.create({
        data: { code: 'fixture-private', nameZh: 'PRIVATE-SUBJECT', institutionId: foreign.id },
      })
    ).id
    await prisma.academic_subject_aliases.create({
      data: {
        subjectId: childSubjectId,
        alias: 'Quantum fixture',
        normalizedAlias: 'quantum fixture',
        scopeKey: institutionId,
      },
    })
    const scholar = async (
      name: string,
      college: string[],
      letter_index: string | null = null,
      research_directions: Prisma.InputJsonValue = [],
    ): Promise<string> => {
      const id = randomUUID()
      ids.push(id)
      await prisma.scholars.create({
        data: {
          id,
          name,
          college,
          letter_index,
          title: 'Professor',
          bio: 'Fictional public profile',
          research_directions,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
      await prisma.institution_people.create({
        data: {
          institutionId,
          key: id,
          internalId: `DEMO-${id}`,
          normalizedInternalId: `demo-${id}`,
          name,
          scholarId: id,
        },
      })
      return id
    }
    for (let i = 0; i < 130; i++)
      await scholar(`Member ${String(i).padStart(3, '0')}`, ['示例理学院'])
    aliceId = await scholar('Alice', ['示例物理系', '示例理学院', '示例物理系'], 'a', [
      { name: '光学', description: 'Photon research' },
    ])
    await scholar('Alice Zhang', ['示例物理系'], 'A')
    await scholar('Bob', ['示例音乐系'], 'B', [{ name: 'Music', description: 'Works with Alice' }])
    await scholar('安宁', ['示例研究中心'], 'A')
    await scholar('张宁', ['示例物理系'], 'Z', { unexpected: 'legacy JSON shape' })
    await scholar('Émile', ['同名单位'])
    await scholar("O'Neil", [])
    await scholar('100%_Lab', ['示例自定义单位'])
    await scholar('赵明', ['未知旧单位'])
    await scholar('王琳', [], 'W')
    await scholar('王琳', ['示例理学院'], 'W')
    await prisma.scholar_subjects.createMany({
      data: [
        { scholarId: aliceId, subjectId },
        { scholarId: aliceId, subjectId: childSubjectId },
        { scholarId: aliceId, subjectId: foreignSubjectId },
      ],
    })
    const person = await prisma.institution_people.findFirstOrThrow({
      where: { scholarId: aliceId },
    })
    for (const key of ['a', 'b']) {
      const position = await prisma.institution_org_positions.create({
        data: {
          institutionId,
          nodeId: privateNodeId,
          key,
          name: `PRIVATE-POSITION-${key}`,
          can_review_content: true,
        },
      })
      await prisma.institution_org_appointments.create({
        data: { institutionId, personId: person.id, positionId: position.id, key },
      })
    }
    const outside = await prisma.scholars.create({
      data: {
        name: 'FOREIGN-SCHOLAR',
        college: ['FOREIGN-UNIT'],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    })
    await prisma.institution_people.create({
      data: {
        institutionId: foreign.id,
        key: 'foreign',
        internalId: 'DEMO-FOREIGN',
        normalizedInternalId: 'demo-foreign',
        name: outside.name,
        scholarId: outside.id,
      },
    })
    app = Fastify()
    await app.register(sensible)
    app.decorate('prisma', prisma)
    app.decorate('oss', { upload: async () => {}, delete: async () => {} } as never)
    app.decorate('deployment', {
      institution: { slug: institution.slug },
      contentAccess: 'public',
      managementMode: 'self_hosted',
      features: { degreeTheses: true },
      scholarTimeline: { generationMode: 'admin' },
    } as DeploymentRuntimeConfig)
    app.decorate('config', {
      JWT_SECRET: randomBytes(48).toString('hex'),
    } as FastifyInstance['config'])
    await app.register(jwtPlugin)
    await app.register(bookmarkRoutes, { prefix: '/bookmarks' })
    await app.register(paperRoutes, { prefix: '/papers' })
    await app.register(thesisRoutes, { prefix: '/v1/theses' })
    await app.register(scholarRoutes, { prefix: '/scholars' })
    await app.register(directoryRoutes, { prefix: '/v1/scholars' })
    await app.register(institutionRoutes, { prefix: '/institutions' })
    await app.register(v1Institutions, { prefix: '/v1/institutions' })
    await app.ready()
    assert.ok((await backfillDirectoryPinyin(prisma)) > 0)
    assert.equal(await backfillDirectoryPinyin(prisma), 0)
    initialSnapshot = await snapshot()
  })
  after(async () => {
    await app?.close()
    await prisma?.$disconnect()
    if (databaseUrl && /^scholar_directory_test_[0-9a-f]{16}$/u.test(schema))
      executeSql(`DROP SCHEMA IF EXISTS "${schema}" CASCADE;`)
  })

  test('upgrades only unsubmitted imports and leaves manual work and collection dates intact', () => {
    const migration = readFileSync(
      path.join(
        apiRoot,
        'prisma/migrations/20261213081000_separate_intake_review_state/migration.sql',
      ),
      'utf8',
    )
    // Model the pre-upgrade state in a disposable session. Never replace live tables.
    executeSql(`
      SET search_path TO pg_temp;
      CREATE TEMP TABLE content_review_cases (
        id int PRIMARY KEY, "institutionId" int, content_type text, status text, "submittedBy" int,
        "intakePolicyId" int, "submittedAt" timestamp, "collectedAt" timestamp,
        CONSTRAINT thesis_unsubmitted_applicant CHECK ("submittedBy" IS NOT NULL OR
          (content_type = 'degree_thesis' AND ((status = 'draft' AND "submittedAt" IS NULL) OR "intakePolicyId" IS NOT NULL)))
      );
      CREATE TEMP TABLE degree_theses ("reviewCaseId" int, "institutionId" int, "importCredentialId" int);
      INSERT INTO content_review_cases VALUES
        (1,1,'paper','draft',1,null,null,null),
        (2,1,'degree_thesis','draft',1,null,null,null),
        (3,1,'degree_thesis','draft',null,null,null,null),
        (4,1,'degree_thesis','draft',null,3,null,'2026-01-01'),
        (5,1,'paper','draft',1,4,null,null),
        (6,1,'paper','pending_review',1,4,now(),null),
        (7,1,'degree_thesis','approved',1,3,now(),now()),
        (8,1,'degree_thesis','changes_requested',1,3,now(),null);
      INSERT INTO degree_theses VALUES (2,1,null),(3,1,2),(4,1,2),(7,1,2),(8,1,2);
      CREATE TEMP TABLE expected AS TABLE content_review_cases;
      UPDATE expected SET status='not_submitted' WHERE id IN (3,4,5);
      ${migration}
      DO $verify$ BEGIN
        IF EXISTS ((TABLE content_review_cases EXCEPT TABLE expected) UNION ALL
                   (TABLE expected EXCEPT TABLE content_review_cases))
        THEN RAISE EXCEPTION 'Unexpected changes to review cases'; END IF;
      END $verify$;
    `)
  })

  test('pages all scholars past the old 100 limit with stable ordering and no duplicates', async () => {
    const first = await directory({ sort: 'name', limit: 24 })
    assert.equal(first.total, ids.length)
    const found: string[] = []
    for (let page = 1; page <= Math.ceil(first.total / 24); page++) {
      const result = await directory({ page, sort: 'name' })
      found.push(...result.items.map((item) => item.id))
    }
    assert.deepEqual([...found].sort(), [...ids].sort())
    assert.equal(new Set(found).size, ids.length)
    assert.deepEqual((await directory({ sort: 'name' })).items, first.items)
    const last = await directory({ page: 100000 })
    assert.equal(last.page, Math.ceil(ids.length / 24))
    assert.ok(last.items.length > 0)
    assert.equal((await directory({ q: 'Member 129' })).items[0].name, 'Member 129')
  })

  test('search handles exact names, prefixes, research, bilingual subjects and literal wildcards', async () => {
    assert.deepEqual(
      (await directory({ q: 'alice' })).items.map((item) => item.name),
      ['Alice', 'Alice Zhang', 'Bob'],
    )
    for (const q of ['Photon', '光学', 'Quantum fixture', 'Example physics', '示例科学'])
      assert.equal((await directory({ q })).items[0].id, aliceId, q)
    assert.deepEqual(
      (await directory({ q: '%_' })).items.map((item) => item.name),
      ['100%_Lab'],
    )
    assert.equal((await directory({ q: "O'Neil" })).total, 1)
    assert.equal((await directory({ q: "' OR 1=1 --" })).total, 0)
    assert.equal((await directory({ q: '\\' })).total, 0)
    assert.equal((await directory({ q: 'PRIVATE-SUBJECT' })).total, 0)
  })

  test('unit navigation uses known types and both hierarchy conventions without exposing positions', async () => {
    const all = await directory()
    const college = all.facets.units.find((unit) => unit.id === `org:${collegeId}`)!
    const department = all.facets.units.find((unit) => unit.id === `org:${departmentId}`)!
    assert.equal(college.kind, 'college')
    assert.equal(department.parentId, college.id)
    assert.equal(department.kind, 'department')
    assert.equal((await directory({ unit: department.id })).total, 3)
    assert.equal((await directory({ unit: college.id })).total, 134)
    assert.equal((await directory({ unit: `org:${legacyId}` })).items[0].name, '安宁')
    for (const label of ['同名单位', '示例自定义单位', '未知旧单位']) {
      const unit = all.facets.units.find((item) => item.name === label)!
      assert.equal(unit.id, `legacy:${label}`)
      assert.equal(unit.kind, 'unit')
    }
    assert.equal((await directory({ unit: 'unassigned' })).total, 2)
    assert.equal(
      all.facets.units.some((unit) => unit.id === `org:${privateNodeId}`),
      false,
    )
    const alice = await directory({ q: 'Alice', unit: department.id, subject_id: subjectId })
    assert.equal(alice.total, 1)
    assert.equal(alice.items[0].units.length, 2)
    assert.equal(alice.facets.units.find((unit) => unit.id === college.id)?.count, 1)
    assert.equal(alice.facets.subjects.find((subject) => subject.id === subjectId)?.count, 1)
  })

  test('subject UUID filtering accepts uppercase and mixed-case identifiers', async () => {
    const queries: Array<Record<string, string | number>> = [
      {},
      { q: 'Alice', unit: `org:${departmentId}`, letter: 'A', sort: 'name', limit: 1 },
    ]
    for (const id of [subjectId, childSubjectId]) {
      const variants = [id.toUpperCase(), id.slice(0, 8).toUpperCase() + id.slice(8)]
      for (const query of queries) {
        const expected = await directory({ ...query, subject_id: id })
        assert.equal(expected.total, 1)
        assert.equal(expected.items[0].id, aliceId)
        for (const subject_id of variants) {
          assert.notEqual(subject_id, id)
          assert.deepEqual(await directory({ ...query, subject_id }), expected)
        }
      }
    }
    assert.equal((await directory()).total, ids.length)
    assert.equal((await directory({ subject_id: foreignSubjectId.toUpperCase() })).total, 0)
    assert.equal((await directory({ subject_id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' })).total, 0)
    assert.equal((await app.inject('/v1/scholars/directory?subject_id=not-a-uuid')).statusCode, 400)
  })

  test('initials, empty results and contextual counts remain consistent', async () => {
    assert.equal((await directory({ letter: 'a' })).total, 3)
    assert.equal((await directory({ letter: '#' })).total, 2)
    assert.equal((await directory({ q: 'Zhao Ming', letter: 'Z' })).items[0]?.name, '赵明')
    assert.equal((await directory({ q: 'zm', letter: '#' })).total, 0)
    assert.equal((await directory({ q: 'zm' })).items[0]?.name, '赵明')
    assert.equal((await directory({ q: 'wanglin' })).total, 2)
    const empty = await directory({ q: 'not-a-real-person', page: 9 })
    assert.equal(empty.total, 0)
    assert.equal(empty.page, 1)
    assert.deepEqual(empty.items, [])
    assert.ok(empty.facets.units.every((unit) => unit.count === 0))
    const music = (await directory()).facets.units.find((unit) => unit.name === '示例音乐系')!
    const result = await directory({ unit: music.id, letter: 'A' })
    assert.equal(result.total, 0)
    assert.deepEqual(result.facets.letters, [{ letter: 'B', count: 1 }])
    assert.equal((await directory({ unit: 'missing-unit' })).total, 0)
    assert.equal((await directory({ subject_id: foreignSubjectId })).total, 0)
  })

  test('name sorting uses ICU when available and duplicate names have an ID tie-break', async () => {
    const result = await directory({ sort: 'name', limit: 60, letter: 'W' })
    assert.equal(result.total, 2)
    assert.deepEqual(
      result.items.map((item) => item.id),
      result.items.map((item) => item.id).sort(),
    )
    const icu = await prisma.$queryRaw<
      Array<{ collname: string }>
    >`SELECT collname FROM pg_collation WHERE collname IN ('zh-Hans-CN-x-icu', 'zh-x-icu') AND collprovider = 'i' AND collnamespace = 'pg_catalog'::regnamespace`
    assert.equal(result.nameOrder, icu.length ? 'pinyin' : 'unicode')
  })

  test('directory remains institution-scoped, lightweight and read-only', async () => {
    const result = await directory({ q: 'Alice' })
    const serialized = JSON.stringify(result)
    for (const value of [
      'FOREIGN-',
      'PRIVATE-',
      'internalId',
      'normalizedInternalId',
      'userId',
      'positionId',
      'appointments',
      'timeline',
      'DEMO-',
    ])
      assert.equal(serialized.includes(value), false, value)
    assert.deepEqual(Object.keys(result.items[0]).sort(), [
      'avatar',
      'id',
      'labels',
      'letter',
      'name',
      'personProfile',
      'research',
      'summary',
      'title',
      'units',
    ])
    assert.equal(
      (await app.inject('/v1/scholars/directory?institution_slug=directory-other')).statusCode,
      403,
    )
    assert.equal(
      await snapshot(),
      initialSnapshot,
      'Directory reads must not change existing data or authority records',
    )
  })

  test('institutional profile editing: filtered directory, permissions, concurrent saves and imports', async () => {
    const foreign = await prisma.institutions.findUniqueOrThrow({
      where: { slug: 'directory-other' },
    })
    const user = async (name: string, role: string, scope = institutionId): Promise<string> => {
      const { id } = await prisma.users.create({
        data: { name, email: name + '@example.invalid', username: name },
      })
      await prisma.institution_memberships.create({
        data: { institutionId: scope, userId: id, role },
      })
      return id
    }
    const admin = await user('editor', 'admin')
    const reader = await user('reader', 'member')
    const outside = await user('foreign-editor', 'owner', foreign.id)
    const item = {
      external_id: 'example-prof-A',
      name: 'Walkthrough A',
      title: 'Imported title',
      bio: 'Imported biography',
      college: [],
    }
    const { targetId: id } = await applyScholarImportItem(app, institutionId, item)
    await applyScholarImportItem(app, institutionId, {
      ...item,
      external_id: 'example-prof-B',
      name: 'Walkthrough B',
    })
    const unit = await prisma.institution_org_nodes.create({
      data: { institutionId: foreign.id, key: 'outside', name: 'Outside', node_type: 'department' },
    })
    const route = '/v1/scholars/' + id + '/basic-profile'
    const headers = (userId: string) => ({
      authorization: 'Bearer ' + app.jwt.sign({ userId, token_type: 'access' }),
    })
    const read = async () => {
      const response = await app.inject({ url: route, headers: headers(admin) })
      assert.equal(response.statusCode, 200, response.body)
      return response.json().data
    }
    const patch = (version: string, changes: Record<string, unknown>, actor = admin) =>
      app.inject({
        method: 'PATCH',
        url: route,
        headers: headers(actor),
        payload: { version, changes },
      })
    assert.equal((await app.inject(route)).statusCode, 401)
    assert.equal((await app.inject({ url: route, headers: headers(outside) })).statusCode, 403)
    assert.equal(
      (
        await app.inject({
          url: route,
          headers: {
            authorization: 'Bearer ' + app.jwt.sign({ userId: admin, token_type: 'integration' }),
          },
        })
      ).statusCode,
      403,
    )
    assert.equal(
      (await app.inject({ url: route.replace(id, randomUUID()), headers: headers(admin) }))
        .statusCode,
      404,
    )
    const current = await read()
    assert.equal(
      current.options.some((o: { id: string }) => o.id === unit.id),
      false,
    )
    assert.equal((await patch(current.version, { units: [unit.id] })).statusCode, 400)
    assert.equal(
      (await patch(current.version, { title: 'No change', role: 'owner' })).statusCode,
      400,
    )
    assert.equal((await patch(current.version, { title: 'Unauthorized' }, reader)).statusCode, 403)
    assert.equal(
      (await patch(current.version, { title: item.title })).json().data.version,
      current.version,
    )
    assert.equal((await directory({ q: 'Walkthrough', unit: 'unassigned' })).total, 2)
    const prior = await snapshot()
    const updates = {
      units: [departmentId],
      title: 'Local title',
      research: [{ name: 'Local topic', description: 'Example' }],
    }
    const pair = await Promise.all([
      patch(current.version, updates),
      patch(current.version, updates),
    ])
    assert.deepEqual(
      pair.map((r) => r.statusCode).sort(),
      [200, 409],
      pair.map((r) => r.body).join(';'),
    )
    assert.equal(
      await snapshot(),
      prior,
      'editing must not mutate original profiles, identities or access',
    )
    const remaining = await directory({ q: 'Walkthrough', unit: 'unassigned' })
    assert.equal(remaining.total, 1)
    assert.equal(remaining.items[0].name, 'Walkthrough B')
    assert.equal(remaining.facets.units.find((u) => u.id === 'unassigned')?.count, 1)
    assert.equal((await directory({ q: 'Local topic', unit: 'org:' + collegeId })).items[0].id, id)
    const detail = await getScholar(app, id)
    assert.deepEqual(detail.college, ['示例物理系'])
    assert.equal(detail.title, updates.title)
    const audit = await prisma.institution_scholar_profile_revisions.findMany({
      where: { institutionId, scholarId: id },
    })
    assert.equal(audit.length, 1)
    assert.equal(audit[0].actorId, admin)
    assert.deepEqual((audit[0].changes as Prisma.JsonObject).title, {
      before: item.title,
      after: updates.title,
      wasManual: false,
      isManual: true,
    })
    const manual = await read()
    const imported = await applyScholarImportItem(app, institutionId, {
      ...item,
      title: 'Next title',
      bio: 'Next biography',
      college: ['Next unit'],
    })
    assert.equal(imported.targetId, id)
    assert.equal((await patch(manual.version, { title: null })).statusCode, 409)
    const synced = await read()
    assert.deepEqual(synced.unitIds, [departmentId])
    assert.equal(synced.title, updates.title)
    assert.equal(synced.bio, 'Next biography')
    assert.deepEqual(synced.research, updates.research)
    await prisma.institution_people.create({
      data: {
        institutionId: foreign.id,
        key: 'shared',
        internalId: 'shared',
        normalizedInternalId: 'shared',
        name: item.name,
        scholarId: id,
      },
    })
    const [other] = await prisma.$queryRaw<
      Array<{ title: string }>
    >`SELECT title FROM institution_scholar_public_basics WHERE "scholarId"=${id}::uuid AND "institutionId"=${foreign.id}::uuid`
    assert.equal(other.title, 'Next title')
    const restored = await patch(synced.version, { title: null, bio: '' })
    assert.equal(restored.statusCode, 200, restored.body)
    assert.equal(restored.json().data.title, 'Next title')
    assert.equal(restored.json().data.bio, '')
    assert.deepEqual(restored.json().data.manual.sort(), ['bio', 'research', 'units'])
  })

  test('import, correction, release and rename share one directory index', async () => {
    const examples = ['高一帆', '顾冰', '郭成辰', 'Gregory M. Green']
    for (const [i, name] of examples.entries()) {
      await applyScholarImportItem(app, institutionId, { external_id: 'example-g-' + i, name })
    }
    const g = await directory({ letter: 'g' })
    assert.deepEqual(g.items.map((s) => s.name).sort(), [...examples].sort())
    assert.equal(g.facets.letters.find((f) => f.letter === 'G')?.count, 4)
    for (const q of ['GYF', 'gao yi fan', 'gaoyifan']) {
      assert.equal((await directory({ letter: 'G', q })).items[0]?.name, '高一帆')
    }
    const user = await prisma.users.create({
      data: { username: 'name-editor', name: 'Editor', email: 'name-editor@example.invalid' },
    })
    await prisma.institution_memberships.create({
      data: { institutionId, userId: user.id, role: 'admin' },
    })
    const item = { external_id: 'reading-1', name: '单明' }
    const { targetId: id } = await applyScholarImportItem(app, institutionId, item)
    await applyScholarImportItem(app, institutionId, { ...item, external_id: 'reading-2' })
    const url = '/v1/scholars/' + id + '/basic-profile'
    const headers = {
      authorization: 'Bearer ' + app.jwt.sign({ userId: user.id, token_type: 'access' }),
    }
    const current = async (): Promise<ProfileData> =>
      (await app.inject({ url, headers })).json().data
    const patch = (version: string, pinyin: string | null) =>
      app.inject({ method: 'PATCH', url, headers, payload: { version, changes: { pinyin } } })
    const original = await current()
    assert.equal(original.pinyin, 'shan ming')
    assert.equal((await directory({ letter: 'S', q: 'sm' })).total, 2)
    assert.equal((await patch(original.version, 'dan')).statusCode, 400)
    assert.equal((await patch(original.version, 'Dan Ming')).statusCode, 200)
    await applyScholarImportItem(app, institutionId, {
      ...item,
      title: 'Updated',
      letter_index: 'X',
    })
    const manual = await current()
    assert.deepEqual(manual.manual, ['pinyin'])
    assert.equal(manual.letter, 'D')
    assert.equal((await directory({ letter: 'S', q: 'shanming' })).total, 1)
    const found = await directory({ q: 'Dàn Míng', letter: 'D' })
    assert.equal(found.items[0]?.id, id)
    assert.deepEqual(found.facets.letters, [{ letter: 'D', count: 1 }])
    assert.equal((await listScholars(app, { q: 'dm', letter: 'd' })).items[0]?.letter_index, 'D')
    assert.deepEqual((await getScholarFacets(app, { q: 'danming' })).data.letters, ['D'])
    assert.equal((await getScholar(app, id)).letter_index, 'D')
    assert.equal((await patch(manual.version, null)).statusCode, 200)
    assert.equal((await directory({ letter: 'X', q: 'sm' })).items[0]?.id, id)
    assert.equal((await patch((await current()).version, 'dan ming')).statusCode, 200)
    const beforeRename = await current()
    await applyScholarImportItem(app, institutionId, { ...item, name: '高明' })
    assert.equal((await patch(beforeRename.version, 'dan ming')).statusCode, 409)
    assert.equal((await directory({ q: 'gaoming', letter: 'G' })).items[0]?.id, id)
    assert.equal((await directory({ q: 'danming' })).total, 0)
    assert.deepEqual((await current()).manual, [])
  })

  test('display-only affiliations retain evidence without changing a person or creating access', async () => {
    const base = { external_id: 'faculty-fixture-12', name: 'Joint Fixture' }
    const source_url = 'https://example.org/faculty/fixture'
    const addition = { name: '示例物理系', role: 'joint' as const, source_url }
    const only = { ...base, affiliations_only: true, affiliations: [addition] }
    const run = (item: ScholarImportItem) => applyScholarImportItem(app, institutionId, item)
    await assert.rejects(run(only), /existing linked/)
    const { targetId: id } = await run({ ...base, college: ['示例理学院', 'Imported unit'] })
    const before = await snapshot()
    await assert.rejects(run({ ...only, name: 'Other' }), /identity/)
    await assert.rejects(run({ ...only, title: 'Unauthorized' }), /mix/)
    await assert.rejects(run({ ...only, affiliations: [addition, addition] }), /unique/)
    await assert.rejects(
      run({
        ...only,
        affiliations: [{ ...addition, source_url: 'https://name:pass@example.org' }],
      }),
      /HTTPS/,
    )
    assert.equal((await run(only)).action, 'updated')
    assert.equal((await run(only)).action, 'unchanged')
    await assert.rejects(
      run({ ...only, affiliations: [{ ...addition, role: 'primary' }] }),
      /Conflicting/,
    )
    assert.equal(await snapshot(), before)
    const result = await directory({ q: base.name, unit: 'org:' + departmentId })
    assert.equal(result.total, 1)
    assert.equal(result.facets.units.find((unit) => unit.id === 'org:' + collegeId)?.count, 1)
    assert.equal(
      result.items[0].units.find((unit) => unit.id === 'org:' + departmentId)?.role,
      'joint',
    )
    assert.ok(!JSON.stringify(result).includes(source_url))
    const detail = await getScholar(app, id)
    assert.deepEqual(
      detail.affiliations.map((a) => a.role),
      ['unspecified', 'unspecified', 'joint'],
    )
    assert.ok(!JSON.stringify(detail).includes(source_url))
    const oldList = await listScholars(app, { college: addition.name, q: base.name })
    assert.equal(oldList.total, 1)
    assert.deepEqual(oldList.items[0].affiliations, detail.affiliations)
    const facets = await getScholarFacets(app, { q: base.name })
    assert.ok(facets.data.colleges.includes(addition.name))

    const admin = await prisma.users.create({
      data: {
        name: 'Affiliation editor',
        username: 'aff-editor',
        email: 'aff-editor@example.org',
        platform_role: 'platform_admin',
      },
    })
    const url = '/v1/scholars/' + id + '/basic-profile'
    const headers = {
      authorization: 'Bearer ' + app.jwt.sign({ userId: admin.id, token_type: 'access' }),
    }
    const read = async (): Promise<ProfileData> => (await app.inject({ url, headers })).json().data
    const edit = (version: string, units: unknown) =>
      app.inject({ method: 'PATCH', url, headers, payload: { version, changes: { units } } })
    const start = await read()
    assert.equal(start.importedUnits[2].sourceUrl, source_url)
    const selected = start.displayUnits.map(({ id, role }) => ({ id, role }))
    assert.equal(selected[1].id, 'keep:1')
    assert.equal(
      (
        await edit(
          start.version,
          selected.map((item) => ({ ...item, role: 'primary' })),
        )
      ).statusCode,
      400,
    )
    assert.equal((await edit(start.version, [{ id: 'keep:4', role: 'joint' }])).statusCode, 400)
    const saved = await edit(
      start.version,
      selected.map((item, i) => (i === 1 ? { ...item, role: 'joint' } : item)),
    )
    assert.equal(saved.statusCode, 200, saved.body)
    const manual = await read()
    assert.equal(manual.displayUnits[1].role, 'joint')
    await assert.rejects(run(only), /manually maintained/)
    await run({ ...base, college: ['示例理学院', 'New source'] })
    const newer = await read()
    assert.deepEqual(newer.displayUnits, manual.displayUnits)
    assert.equal((await edit(manual.version, null)).statusCode, 409)
    assert.equal((await edit(newer.version, null)).statusCode, 200)
    assert.deepEqual((await getScholar(app, id)).college, [
      '示例理学院',
      'New source',
      addition.name,
    ])
    assert.equal((await getScholar(app, id)).affiliations[2].role, 'joint')
    const foreign = await prisma.institutions.findUniqueOrThrow({
      where: { slug: 'directory-other' },
    })
    await prisma.institution_people.create({
      data: {
        institutionId: foreign.id,
        key: 'other-joint',
        internalId: 'other-joint',
        normalizedInternalId: 'other-joint',
        name: base.name,
        scholarId: id,
      },
    })
    const other = await prisma.institution_scholar_public_basics.findUniqueOrThrow({
      where: { institutionId_scholarId: { institutionId: foreign.id, scholarId: id } },
    })
    assert.deepEqual(other.college, ['示例理学院', 'New source'])
  })

  test('adapter reports: scoped read access, isolated credentials, and no false import claims', async () => {
    const slug = 'directory-example'
    const api = '/v1/institutions/' + slug
    const credentials = '/institutions/' + slug + '/api-credentials'
    const foreign = await prisma.institutions.findUniqueOrThrow({
      where: { slug: 'directory-other' },
    })
    const account = async (
      name: string,
      role: string,
      scope = institutionId,
      platform = 'member',
    ): Promise<string> => {
      const { id } = await prisma.users.create({
        data: { name, username: name, email: name + '@example.invalid', platform_role: platform },
      })
      await prisma.institution_memberships.create({
        data: { institutionId: scope, userId: id, role },
      })
      return id
    }
    const owner = await account('connector-owner', 'owner')
    const admin = await account('connector-admin', 'admin')
    const reader = await account('connector-member', 'member')
    const external = await account('connector-outside', 'owner', foreign.id)
    const platform = await account('connector-platform', 'member', institutionId, 'platform_admin')
    const headers = (id: string) => ({
      authorization: 'Bearer ' + app.jwt.sign({ userId: id, token_type: 'access' }),
    })
    const create = (
      user: string,
      scopes: string[],
      reporting?: {
        expectedHours: number
        directoryCredentialId?: string
        thesisCredentialId?: string
      },
    ) =>
      app.inject({
        method: 'POST',
        url: credentials,
        headers: headers(user),
        payload: { name: 'Example adapter', scopes, reporting },
      })
    const noMixed = await create(owner, ['integrations:report', 'papers:import'], {
      expectedHours: 2,
    })
    assert.equal(noMixed.statusCode, 400, noMixed.body)
    assert.equal((await create(owner, ['theses:import', 'integrations:report'])).statusCode, 400)
    assert.equal(
      (await create(admin, ['integrations:report'], { expectedHours: 2 })).statusCode,
      403,
    )
    const source = await prisma.institution_directory_sources.findFirstOrThrow({
      where: { institutionId },
    })
    const dir = await app.inject({
      method: 'POST',
      url: credentials,
      headers: headers(owner),
      payload: {
        name: 'Directory fixture',
        scopes: ['directory:sync'],
        directorySourceId: source.id,
      },
    })
    assert.equal(dir.statusCode, 200, dir.body)
    const thesisWriter = await create(owner, ['theses:import'])
    assert.equal(thesisWriter.statusCode, 200, thesisWriter.body)
    const writerId = thesisWriter.json().data.credential.id
    const created = await create(owner, ['integrations:report'], {
      thesisCredentialId: writerId,
      expectedHours: 2,
      directoryCredentialId: dir.json().data.credential.id,
    })
    assert.equal(created.statusCode, 200, created.body)
    const { credential, clientSecret } = created.json().data
    const list = (user: string, target = api) =>
      app.inject({ url: target + '/connectors', headers: headers(user) })
    assert.equal((await list(reader)).statusCode, 403)
    assert.equal((await list(external)).statusCode, 403)
    assert.equal((await list(admin, api.replace(slug, 'directory-other'))).statusCode, 404)
    assert.equal((await app.inject(api + '/connectors')).statusCode, 401)
    for (const viewer of [owner, admin, platform]) {
      const r = await list(viewer)
      assert.equal(r.statusCode, 200, r.body)
      assert.equal(r.json().data.items[0].checkedAt, null)
    }
    for (const method of ['POST', 'DELETE'] as const) {
      const r = await app.inject({
        method,
        url: credentials + '/' + credential.id + (method === 'POST' ? '/rotate' : ''),
        headers: headers(admin),
        ...(method === 'POST' ? { payload: {} } : {}),
      })
      assert.equal(r.statusCode, 403, r.body)
    }
    const reporter = {
      authorization:
        'Bearer ' +
        app.jwt.sign({
          userId: owner,
          token_type: 'integration',
          institutionId,
          credentialId: credential.id,
          credentialVersion: 1,
          scopes: ['integrations:report'],
        }),
    }
    const endpoint = api + '/connectors/' + credential.clientId + '/report'
    const payload = {
      schemaVersion: 1,
      adapterVersion: '1.0.0',
      checkedAt: new Date().toISOString(),
      items: [
        { key: 'directory', name: 'Directory', kind: 'directory', result: 'auth_failed' },
        { key: 'theses', name: 'Theses', kind: 'theses', result: 'readable' },
      ],
    }
    const report = (url: string, data: typeof payload, h = reporter) =>
      app.inject({ method: 'PUT', url, headers: h, payload: data })
    assert.equal((await report(endpoint, payload, headers(admin))).statusCode, 403)
    assert.equal(
      (await report(endpoint.replace(credential.clientId, 'unknown'), payload)).statusCode,
      403,
    )
    const accepted = await report(endpoint, payload)
    assert.equal(accepted.statusCode, 200, accepted.body)
    assert.equal((await report(endpoint, payload)).statusCode, 200)
    assert.equal(
      (
        await report(endpoint, {
          ...payload,
          checkedAt: new Date(Date.parse(payload.checkedAt) - 1000).toISOString(),
        })
      ).statusCode,
      409,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: api + '/directory/sources/' + source.id + '/runs',
          headers: reporter,
          payload: {},
        })
      ).statusCode,
      403,
    )
    assert.equal(
      (await app.inject({ url: api + '/connectors', headers: reporter })).statusCode,
      403,
    )
    const listed = await list(admin)
    const row = listed.json().data.items[0]
    assert.deepEqual(row.items, payload.items)
    assert.deepEqual(row.theses, { lastDraftAt: null, draftsCreated: 0 })
    assert.deepEqual(row.coverage, [])
    assert.deepEqual(row.directory, { latest: null, preview: null, applied: null })
    assert.equal(listed.body.includes(clientSecret), false)
    assert.equal(listed.body.includes(credential.clientId), false)
    assert.equal(listed.body.includes('secretHash'), false)
    const count = await prisma.institution_directory_runs.count({ where: { institutionId } })
    assert.equal(count, 0)
    const batchKey = 'e'.repeat(64)
    const observedAt = new Date(Date.now() - 60000).toISOString()
    const progressPayload = {
      ...payload,
      schemaVersion: 2,
      policy: {},
      checkedAt: new Date(Date.now() + 1200).toISOString(),
      snapshots: [{ kind: 'theses', batchKey, observedAt, total: 2, held: 0, omitted: 0 }],
    }
    const sendReport = (data: typeof progressPayload) =>
      app.inject({ method: 'PUT', url: endpoint, headers: reporter, payload: data })
    assert.equal(
      (
        await sendReport({
          ...progressPayload,
          snapshots: [{ ...progressPayload.snapshots[0]!, held: 3 }],
        })
      ).statusCode,
      400,
    )
    assert.equal(
      (
        await sendReport({
          ...progressPayload,
          snapshots: [...progressPayload.snapshots, ...progressPayload.snapshots],
        })
      ).statusCode,
      400,
    )
    const progressAck = await sendReport(progressPayload)
    assert.equal(progressAck.statusCode, 200, progressAck.body)
    const snapshot = async () => (await list(admin)).json().data.items[0].coverage[0]
    assert.equal((await snapshot()).state, 'not_started')
    const token = await exchangeIntegrationToken(
      app,
      { protocol: 'https', ip: '127.0.0.1' } as import('fastify').FastifyRequest,
      {
        client_id: thesisWriter.json().data.credential.clientId,
        client_secret: thesisWriter.json().data.clientSecret,
      },
    )
    assert.equal(token.scope, 'theses:import')
    assert.notEqual(app.jwt.decode<{ userId: string }>(token.access_token)?.userId, owner)
    const writer = { authorization: 'Bearer ' + token.access_token }
    const thesis = {
      institution_reference: 'test-ref-001',
      title: 'Synthetic thesis',
      author_name: 'Test Author',
      training_unit: 'College',
      major: 'Subject',
      degree_category: 'Master',
      award_year: 2026,
      advisors: [],
      keywords: [],
      language: 'en',
    }
    const draft = (h: typeof writer, body: typeof thesis, key = batchKey) =>
      app.inject({
        method: 'POST',
        url: '/v1/theses/import-draft?batchKey=' + key,
        headers: h,
        payload: body,
      })
    assert.equal((await draft(reporter, thesis)).statusCode, 403)
    assert.equal((await draft(headers(owner), thesis)).statusCode, 403)
    const firstDraft = await draft(writer, thesis)
    assert.equal(firstDraft.statusCode, 200, firstDraft.body)
    assert.equal(firstDraft.json().data.created, true)
    assert.equal((await draft(writer, thesis)).json().data.created, false)
    assert.equal((await draft(writer, { ...thesis, title: 'Changed' })).statusCode, 409)
    assert.equal((await snapshot()).verified, 1)
    assert.equal((await snapshot()).state, 'partial')
    const second = { ...thesis, institution_reference: 'test-ref-002' }
    assert.equal((await draft(writer, second, 'f'.repeat(64))).statusCode, 200)
    assert.equal((await snapshot()).verified, 1)
    assert.equal((await draft(writer, second)).json().data.created, false)
    assert.equal((await snapshot()).state, 'complete')
    const stored = await prisma.degree_theses.findUniqueOrThrow({
      where: { id: firstDraft.json().data.id },
      include: { current_version: true, review_case: true },
    })
    assert.equal(stored.current_version?.visibility, 'restricted')
    assert.equal(stored.review_case.status, 'not_submitted')
    assert.equal(stored.submittedBy, null)
    assert.equal(stored.review_case.submittedBy, null)
    assert.equal(stored.current_version?.createdBy, null)
    assert.equal(stored.importCredentialId, writerId)
    assert.equal(stored.publishedVersionId, null)
    const inbox = (user: string) =>
      app.inject({
        url: '/v1/theses/review-queue?queue=imported',
        headers: headers(user),
      })
    for (const user of [reader, external]) assert.equal((await inbox(user)).statusCode, 403)
    const queue = await inbox(admin)
    assert.equal(queue.statusCode, 200, queue.body)
    assert.equal(queue.json().data.total, 2)
    const summary = await app.inject({
      url: '/v1/theses/management-summary',
      headers: headers(admin),
    })
    assert.equal(summary.statusCode, 200, summary.body)
    assert.equal(summary.json().data.imported_drafts, queue.json().data.total)
    assert.deepEqual(queue.json().data.items[0].record_state, {
      source: 'integration',
      collection: 'uncollected',
      review: 'not_submitted',
      publication: 'unpublished',
    })
    const history = queue.json().data.items[0].review_history
    assert.equal(history.length, 1)
    assert.equal(history[0].actor_id, null)
    assert.equal(history[0].actor_name, 'Example adapter')
    assert.equal(history[0].action, 'draft_imported')
    assert.equal(history[0].notes, null)
    assert.equal(
      (await app.inject({ url: '/v1/theses/mine', headers: headers(owner) })).json().data.total,
      0,
    )
    const resource = '/v1/theses/' + stored.id
    assert.equal(
      (await app.inject({ method: 'POST', url: resource + '/submit', headers: writer })).statusCode,
      403,
    )
    assert.equal(
      (
        await app.inject({
          method: 'PUT',
          url: resource,
          headers: headers(admin),
          payload: { ...thesis, institution_reference: 'changed', visibility: 'restricted' },
        })
      ).statusCode,
      409,
    )
    const submitted = await app.inject({
      method: 'POST',
      url: resource + '/submit',
      headers: headers(admin),
    })
    assert.equal(submitted.statusCode, 200, submitted.body)
    assert.equal(submitted.json().data.submitted_by, admin)
    assert.equal(submitted.json().data.status, 'pending_review')
    assert.equal((await inbox(admin)).json().data.total, 1)
    assert.equal((await draft(writer, thesis)).json().data.created, false)
    assert.equal(
      (await prisma.content_review_cases.findUniqueOrThrow({ where: { id: stored.reviewCaseId } }))
        .submittedBy,
      admin,
    )
    const intake = '/v1/institutions/intake'
    const policyUrl = intake + '/policies/' + writerId + '/degree_thesis'
    const configure = (revision: number, mode: string, user = owner, fulltext = 'restricted') =>
      app.inject({
        method: 'PUT',
        url: policyUrl,
        headers: headers(user),
        payload: {
          revision,
          mode,
          metadata: mode === 'publish' ? 'public' : 'restricted',
          fulltext,
          reason: 'Synthetic grant',
          confirmRelease: mode === 'publish',
        },
      })
    const receive = (ref: string, release?: object) =>
      app.inject({
        method: 'POST',
        url: '/v1/theses/intake',
        headers: writer,
        payload: { ...thesis, institution_reference: ref, student_id: 'PRIVATE-STUDENT', release },
      })
    const publicList = async () => (await app.inject({ url: '/v1/theses' })).json().data
    const queueUrl = intake + '/queue?filter=all&offset=0'
    assert.equal((await receive('unconfigured')).statusCode, 409)
    assert.equal((await configure(0, 'publish', admin)).statusCode, 403)
    assert.equal((await app.inject({ url: policyUrl, headers: writer })).statusCode, 403)
    const saved = await configure(0, 'collect')
    assert.equal(saved.statusCode, 200, saved.body)
    assert.equal((await configure(0, 'publish')).statusCode, 409)
    const collectOnly = (ref: string, extras: object = {}) =>
      app.inject({
        method: 'POST',
        url: '/v1/theses/intake/collect',
        headers: writer,
        payload: {
          ...thesis,
          institution_reference: ref,
          student_id: 'PRIVATE-STUDENT',
          ...extras,
        },
      })
    const priorDraft = await collectOnly('test-ref-002', { student_id: undefined })
    assert.equal(priorDraft.json().data.outcome, 'replayed')
    assert.equal(priorDraft.json().data.issue, 'not_collected')
    const filename = { ...thesis, abstract: 'record_摘要.txt' }
    assert.equal((await draft(writer, filename)).statusCode, 400)
    assert.equal(
      (await collectOnly('bad', { abstract: 'https://example.invalid/file' })).statusCode,
      400,
    )
    assert.equal(
      (
        await collectOnly('bad', {
          release: { metadata: 'public', fulltext: 'restricted', reference: 'not-allowed' },
        })
      ).statusCode,
      400,
    )
    app.config.INSTITUTION_CODE = 'UNI'
    const collected = await collectOnly('internal')
    delete app.config.INSTITUTION_CODE
    assert.equal(collected.statusCode, 200, collected.body)
    assert.equal(collected.json().data.outcome, 'collected')
    const entry = await prisma.degree_theses.findUniqueOrThrow({
      where: { id: collected.json().data.id },
      include: { current_version: true, review_case: true },
    })
    assert.match(entry.record_code, /^UNI-THS-[0-9A-HJKMNP-TV-Z]{20}$/u)
    assert.equal(entry.current_version?.abstract, null)
    assert.equal(entry.current_version?.visibility, 'restricted')
    assert.ok(entry.review_case.collectedAt)
    assert.equal(entry.review_case.status, 'not_submitted')
    assert.equal(entry.publishedVersionId, null)
    assert.equal((await collectOnly('internal')).json().data.outcome, 'replayed')
    const editEntry = (abstract: string) =>
      app.inject({
        method: 'PUT',
        url: '/v1/theses/' + entry.id,
        headers: headers(admin),
        payload: {
          ...thesis,
          institution_reference: 'internal',
          student_id: 'PRIVATE-STUDENT',
          visibility: 'public',
          fulltext_visibility: 'restricted',
          abstract,
        },
      })
    assert.equal((await editEntry('C:\\files\\abstract.txt')).statusCode, 400)
    assert.equal((await publicList()).total, 0)
    assert.equal((await configure(1, 'publish')).statusCode, 200)
    assert.equal((await collectOnly('drift')).statusCode, 412)
    assert.equal(await prisma.degree_theses.count({ where: { institution_reference: 'drift' } }), 0)
    const grant = { metadata: 'public', fulltext: 'restricted', reference: 'LIBRARY-1' }
    assert.equal((await receive('internal')).json().data.created, false)
    assert.equal((await receive('internal', grant)).statusCode, 409)
    assert.equal((await receive('missing')).statusCode, 200)
    assert.equal((await receive('limited', { ...grant, metadata: 'institution' })).statusCode, 200)
    assert.equal((await publicList()).total, 0)
    const released = await receive('publicTheses', grant)
    assert.equal(released.statusCode, 200, released.body)
    assert.equal(released.json().data.outcome, 'listed')
    assert.equal((await receive('publicTheses', grant)).json().data.created, false)
    const publicTheses = await publicList()
    assert.equal(publicTheses.total, 1)
    assert.equal(publicTheses.items[0].record_state, null)
    assert.equal(publicTheses.items[0].published_version.fulltext_visibility, 'restricted')
    assert.equal(publicTheses.items[0].published_version.student_id, null)
    assert.doesNotMatch(JSON.stringify(publicTheses), /LIBRARY-1|PRIVATE-STUDENT|Synthetic grant/)
    assert.equal((await configure(2, 'publish', owner, 'public')).statusCode, 200)
    assert.equal((await receive('no-pdf', { ...grant, fulltext: 'public' })).statusCode, 200)
    assert.equal((await publicList()).total, 1)
    assert.equal((await configure(3, 'review')).statusCode, 200)
    assert.equal((await collectOnly('review-drift')).statusCode, 412)
    const routed = await receive('routed')
    assert.equal(routed.statusCode, 200, routed.body)
    assert.equal(routed.json().data.outcome, 'pending_review')
    const review = await prisma.degree_theses.findUniqueOrThrow({
      where: { id: routed.json().data.id },
      include: { review_case: true },
    })
    assert.equal(review.review_case.status, 'pending_review')
    assert.equal(review.submittedBy, null)
    assert.equal((await app.inject({ url: queueUrl, headers: headers(reader) })).statusCode, 403)
    const desk = await app.inject({ url: queueUrl, headers: headers(admin) })
    assert.equal(desk.statusCode, 200, desk.body)
    assert.equal(desk.json().data.total, 5)
    const issues = await app.inject({
      url: queueUrl.replace('all', 'issues'),
      headers: headers(admin),
    })
    assert.equal(issues.json().data.total, 3)
    const item = issues.json().data.items[0]
    const accept = () =>
      app.inject({
        method: 'POST',
        url: intake + '/queue/' + item.caseId,
        headers: headers(admin),
        payload: {
          versionId: item.versionId,
          action: 'collect',
          reason: 'Verified catalog record',
        },
      })
    const manuallyAccepted = await accept()
    assert.equal(manuallyAccepted.statusCode, 200, manuallyAccepted.body)
    assert.equal((await accept()).statusCode, 409)
    assert.equal((await publicList()).total, 1)
    const withPdf = async (ref: string, file: string, embargoUntil?: string): Promise<string> => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/theses/intake',
        headers: writer,
        payload: {
          ...thesis,
          institution_reference: ref,
          release: { ...grant, fulltext: file, embargoUntil },
          pdf: Buffer.from('%PDF-1.4 synthetic fixture').toString('base64'),
        },
      })
      assert.equal(response.statusCode, 200, response.body)
      const storedPdf = await prisma.degree_thesis_versions.findFirstOrThrow({
        where: { thesisId: response.json().data.id },
      })
      return storedPdf.fileId!
    }
    assert.equal((await configure(4, 'publish')).statusCode, 200)
    const closed = await withPdf('restricted-file', 'public')
    await assert.rejects(getPreviewUrl(app, closed, reader), { statusCode: 403 })
    assert.equal((await configure(5, 'publish', owner, 'public')).statusCode, 200)
    const later = await withPdf('later-file', 'public', '2099-01-01')
    await assert.rejects(getPreviewUrl(app, later, reader), { statusCode: 403 })
    const granted = await withPdf('released-file', 'public')
    assert.equal((await getPreviewUrl(app, granted, reader)).id, granted)
    const approve = await app.inject({
      method: 'POST',
      url: '/v1/theses/' + review.id + '/review',
      headers: headers(admin),
      payload: { decision: 'approve', expectedVersionId: review.currentVersionId },
    })
    assert.equal(approve.statusCode, 200, approve.body)
    assert.equal(approve.json().data.status, 'approved')
    assert.ok(approve.json().data.collected_at)
    assert.equal(approve.json().data.published_version, null)
    const internal = await app.inject({
      url: queueUrl.replace('all', 'collected'),
      headers: headers(admin),
    })
    assert.ok(
      internal
        .json()
        .data.items.some((entry: { subjectId: string }) => entry.subjectId === review.id),
    )
    const memberPolicy = await app.inject({
      method: 'PUT',
      url: policyUrl,
      headers: headers(owner),
      payload: {
        revision: 6,
        mode: 'publish',
        metadata: 'institution',
        fulltext: 'restricted',
        reason: 'Institution catalog',
        confirmRelease: true,
      },
    })
    assert.equal(memberPolicy.statusCode, 200, memberPolicy.body)
    const campus = await receive('institution', { ...grant, metadata: 'institution' })
    assert.equal(campus.statusCode, 200, campus.body)
    const detail = '/v1/theses/' + campus.json().data.id
    assert.equal((await app.inject({ url: detail, headers: headers(reader) })).statusCode, 200)
    assert.notEqual((await app.inject({ url: detail, headers: headers(external) })).statusCode, 200)
    assert.equal((await publicList()).total, 4)
    const enriched = await editEntry('A verified abstract in plain text.')
    assert.equal(enriched.statusCode, 200, enriched.body)
    assert.deepEqual(enriched.json().data.record_state, {
      source: 'integration',
      collection: 'collected',
      review: 'not_submitted',
      publication: 'unpublished',
    })
    assert.equal(enriched.json().data.collected_at, entry.review_case.collectedAt?.toISOString())
    const submitEntry = await app.inject({
      method: 'POST',
      url: '/v1/theses/' + entry.id + '/submit',
      headers: headers(admin),
    })
    assert.equal(submitEntry.statusCode, 200, submitEntry.body)
    assert.equal(submitEntry.json().data.record_state.review, 'pending_review')
    assert.equal(submitEntry.json().data.record_state.collection, 'collected')
    assert.equal((await publicList()).total, 4)
    const reviewed = await app.inject({
      method: 'POST',
      url: '/v1/theses/' + entry.id + '/review',
      headers: headers(owner),
      payload: { decision: 'approve', expectedVersionId: enriched.json().data.current_version.id },
    })
    assert.equal(reviewed.statusCode, 200, reviewed.body)
    assert.equal(
      reviewed.json().data.published_version.abstract,
      'A verified abstract in plain text.',
    )
    assert.equal(reviewed.json().data.record_state.publication, 'published')
    assert.equal(reviewed.json().data.collected_at, entry.review_case.collectedAt?.toISOString())
    assert.equal(reviewed.json().data.published_version.fulltext_visibility, 'restricted')
    assert.equal((await publicList()).total, 5)
    const revised = await editEntry('An unapproved revision.')
    assert.equal(revised.statusCode, 200, revised.body)
    assert.deepEqual(revised.json().data.record_state, {
      source: 'integration',
      collection: 'collected',
      review: 'not_submitted',
      publication: 'previous_version',
    })
    assert.equal(revised.json().data.collected_at, entry.review_case.collectedAt?.toISOString())
    const publicDetail = await app.inject({ url: '/v1/theses/' + entry.id })
    assert.equal(publicDetail.statusCode, 200, publicDetail.body)
    assert.equal(publicDetail.json().data.record_state, null)
    assert.equal(
      publicDetail.json().data.published_version.abstract,
      'A verified abstract in plain text.',
    )
    assert.doesNotMatch(publicDetail.body, /An unapproved revision/)
    const paperWriter = await create(owner, ['papers:import'])
    assert.equal(paperWriter.statusCode, 200, paperWriter.body)
    const paperSource = paperWriter.json().data
    const paperKey = await exchangeIntegrationToken(
      app,
      { protocol: 'https', ip: '127.0.0.1' } as import('fastify').FastifyRequest,
      {
        client_id: paperSource.credential.clientId,
        client_secret: paperSource.clientSecret,
      },
    )
    const paperUrl = intake + '/policies/' + paperSource.credential.id + '/paper'
    for (const [i, mode] of ['draft', 'collect', 'review', 'publish'].entries()) {
      const configured = await app.inject({
        method: 'PUT',
        url: paperUrl,
        headers: headers(owner),
        payload: {
          revision: i,
          mode,
          reason: 'Approved metadata source',
          confirmRelease: mode === 'publish',
          metadata: mode === 'publish' ? 'public' : 'restricted',
          fulltext: 'restricted',
        },
      })
      assert.equal(configured.statusCode, 200, configured.body)
      const doi = '10.1234/intake-' + mode
      const result = await app.inject({
        method: 'POST',
        url: api + '/imports/papers',
        headers: {
          authorization: 'Bearer ' + paperKey.access_token,
          'idempotency-key': 'test-intake-' + mode,
        },
        payload: {
          items: [
            {
              title: 'Test ' + mode,
              doi,
              publish_year: 2025,
              paper_type: 0,
              journal_name: 'Journal',
              authors: [{ name: 'Author', order: 1 }],
              authors_complete: true,
            },
          ],
        },
      })
      assert.equal(result.statusCode, 200, result.body)
      const row = await prisma.paper_claims.findFirst({
        where: { institutionId, paper: { doi } },
        include: { review_case: true },
      })
      assert.ok(row, result.body)
      assert.equal(
        row.review_case.status,
        mode === 'publish' ? 'approved' : mode === 'review' ? 'pending_review' : 'not_submitted',
      )
      assert.equal(Boolean(row.review_case.collectedAt), ['collect', 'publish'].includes(mode))
      assert.equal(row.fullTextRestricted, true)
      if (mode === 'draft' || mode === 'collect') {
        const listing = await app.inject({
          url: queueUrl.replace('all', mode === 'collect' ? 'collected' : 'unverified'),
          headers: headers(admin),
        })
        assert.equal(listing.statusCode, 200, listing.body)
        const record = listing
          .json()
          .data.items.find((item: { reference: string }) => item.reference === doi)
        assert.deepEqual(record?.state, {
          source: 'integration',
          collection: mode === 'collect' ? 'collected' : 'uncollected',
          review: 'not_submitted',
          publication: 'unpublished',
        })
      }
    }
    for (const url of [
      '/papers/?scope=institution&institution_id=' + institutionId + '&review_status=not_submitted',
      '/papers/review-queue?reviewStatus=not_submitted',
      '/papers/institution-uploads?institution_id=' +
        institutionId +
        '&review_status=not_submitted',
    ]) {
      const response = await app.inject({ url, headers: headers(admin) })
      assert.equal(response.statusCode, 200, response.body)
      const result = response.json()
      assert.equal(result.statusTotals.draft, 0)
      assert.equal(result.statusTotals.not_submitted, 2)
      for (const mode of ['collect', 'draft']) {
        const item = result.items.find(
          (paper: { doi: string }) => paper.doi === '10.1234/intake-' + mode,
        )
        assert.equal(
          item?.recordState?.collection,
          mode === 'collect' ? 'collected' : 'uncollected',
        )
      }
    }
    const workflow = await prisma.institution_review_workflows.create({
      data: {
        institutionId,
        key: 'test-intake',
        name: 'Intake review',
        is_active: true,
      },
    })
    await prisma.institution_review_workflow_bindings.create({
      data: {
        institutionId,
        workflowId: workflow.id,
        binding_type: 'institution_default',
        content_type: 'degree_thesis',
        is_active: true,
      },
    })
    assert.equal((await configure(7, 'publish')).statusCode, 409)
    const blocked = await receive('workflow-required', { ...grant, metadata: 'institution' })
    assert.equal(blocked.statusCode, 200, blocked.body)
    assert.equal(blocked.json().data.outcome, 'held')
    const held = await prisma.degree_theses.findUniqueOrThrow({
      where: { id: blocked.json().data.id },
      include: { review_case: true },
    })
    assert.equal(held.review_case.intakeIssue, 'review_required')
    assert.equal(held.publishedVersionId, null)
    const dirKey = 'd'.repeat(64)
    const stage = await prisma.institution_directory_runs.create({
      data: {
        institutionId,
        sourceId: source.id,
        credentialId: dir.json().data.credential.id,
        sequence: 100,
        mode: 'incremental',
        idempotencyKey: 'snapshot:' + dirKey,
        expectedPages: 1,
        expectedRows: 8,
        status: 'validated',
      },
    })
    const dirReport = {
      ...progressPayload,
      checkedAt: new Date(Date.now() + 4000).toISOString(),
      snapshots: [
        { kind: 'directory', batchKey: dirKey, observedAt, total: 10, held: 1, omitted: 1 },
      ],
    }
    assert.equal((await sendReport(dirReport)).statusCode, 200)
    assert.equal((await snapshot()).pending, 0)
    assert.equal((await snapshot()).state, 'preview_only')
    assert.equal((await snapshot()).runId, stage.id)
    await assert.rejects(
      prisma.institution_directory_runs.update({
        where: { id: stage.id },
        data: { status: 'applied', appliedAt: new Date() },
      }),
      /writer grant/,
    )
    assert.equal((await snapshot()).verified, 0)
    const changed = {
      ...dirReport,
      checkedAt: new Date(Date.now() + 10000).toISOString(),
      snapshots: [{ ...dirReport.snapshots[0]!, total: 11 }],
    }
    assert.equal((await sendReport(changed)).statusCode, 409)
    const revoke = await app.inject({
      method: 'DELETE',
      url: credentials + '/' + credential.id,
      headers: headers(owner),
    })
    assert.equal(revoke.statusCode, 200, revoke.body)
    assert.equal((await report(endpoint, payload)).statusCode, 401)
    assert.equal((await list(admin)).json().data.items[0].credentialStatus, 'revoked')
  })
  test('resource access: deduplication, atomic reservations, privacy, expiry and interventions', async () =>
    exerciseAccess(app, institutionId))
  test('roster: preview, scope, verified works, batch selection and no source writes', async () =>
    exerciseRoster(app, prisma, institutionId))
  test('timeline: UUID ingestion, current metadata and scoped visibility', async () =>
    exerciseTimelinePapers(app, prisma, institutionId, aliceId))
})
