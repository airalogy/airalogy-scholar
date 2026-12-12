import assert from 'node:assert/strict'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { defaults } from '../../src/resource-access/policy'
import { reserveAccess } from '../../src/resource-access/service'
import { purgeExpired } from '../../src/plugins/app/resource-access-retention'

export const exerciseAccess = async (
  app: FastifyInstance,
  institutionId: string,
): Promise<void> => {
  const db = app.prisma
  const account = async (name: string, role: string): Promise<string> => {
    const u = await db.users.create({
      data: { name, username: name, email: name + '@example.invalid', platform_role: 'member' },
    })
    await db.institution_memberships.create({ data: { institutionId, userId: u.id, role } })
    return u.id
  }
  const owner = await account('access-owner', 'owner')
  const admin = await account('access-admin', 'admin')
  const userId = await account('access-reader', 'member')
  const root = '/v1/institutions/resource-access'
  const headers = (id: string) => ({
    authorization: 'Bearer ' + app.jwt.sign({ userId: id, token_type: 'access' }),
  })
  const query = (id: string, view = 'overview', extra = '') =>
    app.inject({
      url: root + '?days=7&kind=all&offset=0&view=' + view + extra,
      headers: headers(id),
    })
  assert.equal((await query(userId)).statusCode, 403)
  assert.equal((await query(admin, 'accounts')).statusCode, 403)
  const save = (id: string) =>
    app.inject({
      method: 'PUT',
      url: root + '/policy',
      headers: headers(id),
      payload: {
        revision: 0,
        settings: { ...defaults, unique10: 1, parallel: 2, retention: 7 },
        reason: 'Synthetic limits',
      },
    })
  assert.equal((await save(admin)).statusCode, 403)
  const saved = await save(owner)
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal((await save(owner)).statusCode, 409)
  const files = await Promise.all(
    ['alpha', 'beta'].map((original_name) =>
      db.oss_files.create({
        data: {
          original_name,
          file_size: 50,
          hash: original_name,
          mime_type: 'application/pdf',
          prefix: 'scholar/theses',
          institutionId,
          createdAt: new Date(),
        },
      }),
    ),
  )
  const reply = {
    header() {
      return this
    },
  } as unknown as FastifyReply
  const reserve = (i: number, accessType: 'download' | 'preview' = 'preview') =>
    reserveAccess(app, reply, {
      institutionId,
      ossFileId: files[i]!.id,
      userId,
      paperId: null,
      accessType,
      requestId: 'fake',
      userAgent: null,
      ipAddress: '127.0.0.1',
      thesis: true,
    })
  const requests = await Promise.allSettled([reserve(0), reserve(0), reserve(0)])
  assert.equal(requests.filter((r) => r.status === 'fulfilled').length, 2, JSON.stringify(requests))
  await db.file_access_audits.updateMany({
    where: { userId, outcome: 'processing' },
    data: { outcome: 'served' },
  })
  const finish = async (id: string) =>
    db.file_access_audits.update({ where: { id }, data: { outcome: 'served' } })
  await finish(await reserve(0, 'download'))
  await assert.rejects(reserve(1), { statusCode: 429 })
  await assert.rejects(reserve(0), { statusCode: 429 })
  const limited = await query(admin)
  assert.equal(limited.statusCode, 200, limited.body)
  assert.equal(limited.json().data.settings, null)
  assert.ok(!limited.body.includes('access-reader'))
  const page = await query(owner, 'alerts')
  assert.equal(page.statusCode, 200, page.body)
  const report = page.json().data
  assert.equal(report.total, 1)
  assert.equal(report.summary.previews, 2)
  assert.equal(report.summary.files, 1)
  assert.equal(report.summary.downloads, 1)
  assert.equal(report.summary.blocked, 3)
  assert.equal(report.items[0].signal, 'unique10')
  const action = (action: string, revision: number, by = owner) =>
    app.inject({
      method: 'POST',
      url: root + '/accounts/' + userId,
      headers: headers(by),
      payload: {
        action,
        revision,
        minutes: action === 'reset' ? 0 : 30,
        reason: 'Testing access control',
      },
    })
  assert.equal((await action('boost', 0, admin)).statusCode, 403)
  assert.equal((await action('boost', 0)).statusCode, 200)
  assert.equal((await action('hold', 0)).statusCode, 409)
  await finish(await reserve(1))
  const accounts = await query(owner, 'accounts', '&q=access-reader')
  assert.equal(accounts.json().data.total, 1)
  assert.equal(accounts.json().data.items[0].cooldown, null)
  const version = accounts.json().data.items[0].version
  assert.equal((await action('hold', version)).statusCode, 200)
  await assert.rejects(reserve(0), { statusCode: 429 })
  const hold = await db.resource_access_actions.findFirstOrThrow({
    where: { targetId: userId },
    orderBy: { id: 'desc' },
  })
  await db.resource_access_actions.update({
    where: { id: hold.id },
    data: { until: new Date(Date.now() - 1000) },
  })
  await finish(await reserve(0))
  assert.equal((await action('reset', hold.id)).statusCode, 200)
  assert.equal((await query(owner, 'history')).json().data.total, 4)
  const resources = await query(owner, 'resources')
  assert.equal(resources.statusCode, 200, resources.body)
  assert.equal(resources.json().data.total, 2)
  assert.equal(await purgeExpired(app), 0)
  await db.file_access_audits.updateMany({
    where: { userId, outcome: 'blocked' },
    data: { purgeAfter: new Date(Date.now() - 1000) },
  })
  assert.equal(await purgeExpired(app), 4)
  assert.equal((await query(owner)).json().data.summary.files, 2)
}
