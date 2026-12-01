import type { FastifyInstance } from 'fastify'
import { readEvidence } from './evidence'
import { Check } from 'typebox/value'
import { lockMutationScope } from '../../utils/advisory-lock'
import { reportSchema, type ConnectorReport } from './schema'

export const saveReport = async (
  app: FastifyInstance,
  institutionId: string,
  credentialId: string,
  clientId: string,
  report: ConnectorReport,
): Promise<void> => {
  const checkedAt = new Date(report.checkedAt)
  if (
    !Number.isFinite(+checkedAt) ||
    +checkedAt > Date.now() + 60000 ||
    new Set(report.items.map((i) => i.key)).size !== report.items.length ||
    report.items.some((i) => !i.name.trim())
  )
    throw app.httpErrors.badRequest('Invalid check time or item identity')
  const snapshot = {
    schemaVersion: report.schemaVersion,
    adapterVersion: report.adapterVersion,
    checkedAt: checkedAt.toISOString(),
    items: report.items
      .map(({ key, name, kind, result }) => ({ key, name: name.trim(), kind, result }))
      .sort((a, b) => a.key.localeCompare(b.key)),
  }
  await app.prisma.$transaction(async (tx) => {
    await lockMutationScope(tx, 'credentials', 'report:' + credentialId)
    const binding = await tx.institution_connector_reports.findFirst({
      where: {
        credentialId,
        reporter: {
          institutionId,
          clientId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          scopes: { equals: ['integrations:report'] },
        },
      },
    })
    if (!binding)
      throw app.httpErrors.forbidden('Reporting credential is not bound to this adapter')
    if (binding.checkedAt && +binding.checkedAt >= +checkedAt) {
      const old = binding.snapshot
      if (
        +binding.checkedAt === +checkedAt &&
        Check(reportSchema, old) &&
        old.adapterVersion === snapshot.adapterVersion &&
        old.items.length === snapshot.items.length &&
        old.items.every((v, i) => {
          const n = snapshot.items[i]
          return (
            n && v.key === n.key && v.kind === n.kind && v.result === n.result && v.name === n.name
          )
        })
      )
        return
      throw app.httpErrors.conflict('A newer or conflicting report already exists')
    }
    await tx.institution_connector_reports.update({
      where: { credentialId },
      data: { snapshot, checkedAt },
    })
  })
}

export const listConnectors = async (app: FastifyInstance, institutionId: string) => {
  const bindings = await app.prisma.institution_connector_reports.findMany({
    where: { reporter: { institutionId } },
    include: { reporter: { select: { name: true, revokedAt: true, expiresAt: true } } },
    orderBy: [{ reporter: { name: 'asc' } }, { credentialId: 'asc' }],
  })
  const { directory, theses } = await readEvidence(
    app,
    institutionId,
    bindings.flatMap((b) => (b.directoryCredentialId ? [b.directoryCredentialId] : [])),
    bindings.flatMap((b) => (b.thesisCredentialId ? [b.thesisCredentialId] : [])),
  )
  const items = bindings.map((b) => {
    const snapshot = Check(reportSchema, b.snapshot) ? b.snapshot : null
    const cred = b.reporter
    const credentialStatus = cred.revokedAt
      ? ('revoked' as const)
      : +cred.expiresAt <= Date.now()
        ? ('expired' as const)
        : ('active' as const)
    return {
      id: b.credentialId,
      name: cred.name,
      credentialStatus,
      expectedHours: b.expectedHours,
      checkedAt: b.checkedAt?.toISOString() ?? null,
      staleAt: b.checkedAt
        ? new Date(+b.checkedAt + b.expectedHours * 3600000).toISOString()
        : null,
      adapterVersion: snapshot?.adapterVersion ?? null,
      items: snapshot?.items ?? [],
      directory: b.directoryCredentialId ? (directory.get(b.directoryCredentialId) ?? null) : null,
      theses: b.thesisCredentialId ? (theses.get(b.thesisCredentialId) ?? null) : null,
    }
  })
  return { code: 0 as const, data: { items } }
}
