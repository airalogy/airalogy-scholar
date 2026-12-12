import type { FastifyInstance } from 'fastify'
import { readCoverage } from './coverage'
import { readEvidence } from './evidence'
import { Check } from 'typebox/value'
import { isDeepStrictEqual } from 'node:util'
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
    (report.schemaVersion === 2 &&
      report.sourceRevisions &&
      (new Set(report.sourceRevisions.map((i) => i.kind)).size !== report.sourceRevisions.length ||
        report.sourceRevisions.some(
          (i) =>
            !Number.isFinite(Date.parse(i.observedAt)) ||
            Date.parse(i.observedAt) > +checkedAt ||
            !report.items.some((f) => f.kind === i.kind),
        ))) ||
    (report.schemaVersion === 2 &&
      report.preparationIssue &&
      (Date.parse(report.preparationIssue.at) > +checkedAt || !!report.snapshots?.length)) ||
    +checkedAt > Date.now() + 60000 ||
    (report.schemaVersion === 2 &&
      report.policy.nextCheckAt != null &&
      !(Date.parse(report.policy.nextCheckAt) > +checkedAt)) ||
    (report.schemaVersion === 2 &&
      report.snapshots &&
      (new Set(report.snapshots.map((s) => s.kind)).size !== report.snapshots.length ||
        report.snapshots.some(
          (s) =>
            !Number.isFinite(Date.parse(s.observedAt)) ||
            Date.parse(s.observedAt) > +checkedAt ||
            s.held + s.omitted > s.total ||
            !report.items.some((i) => i.kind === s.kind),
        ))) ||
    new Set(report.items.map((i) => i.key)).size !== report.items.length ||
    report.items.some((i) => !i.name.trim() || ('sourceTotal' in i && i.result !== 'readable'))
  )
    throw app.httpErrors.badRequest('Invalid check time or item identity')
  const snapshot = {
    schemaVersion: report.schemaVersion,
    adapterVersion: report.adapterVersion,
    checkedAt: checkedAt.toISOString(),
    ...(report.schemaVersion === 2 ? { policy: report.policy } : {}),
    ...(report.schemaVersion === 2 && report.snapshots ? { snapshots: report.snapshots } : {}),
    ...(report.schemaVersion === 2 && report.preparationIssue
      ? { preparationIssue: report.preparationIssue }
      : {}),
    ...(report.schemaVersion === 2 && report.sourceRevisions
      ? { sourceRevisions: report.sourceRevisions }
      : {}),
    items: report.items
      .map((i) => ({ ...i, name: i.name.trim() }))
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
    const old = binding.snapshot
    if (
      report.schemaVersion === 2 &&
      report.snapshots &&
      Check(reportSchema, old) &&
      old.schemaVersion === 2
    ) {
      for (const current of report.snapshots) {
        const prev = old.snapshots?.find((s) => s.kind === current.kind)
        if (
          prev &&
          (Date.parse(prev.observedAt) > Date.parse(current.observedAt) ||
            (prev.batchKey === current.batchKey &&
              (prev.sourceRevision !== current.sourceRevision ||
                prev.total !== current.total ||
                prev.held !== current.held ||
                prev.omitted !== current.omitted)))
        ) {
          throw app.httpErrors.conflict('Snapshot identity or counts conflict with prior report')
        }
      }
    }
    if (binding.checkedAt && +binding.checkedAt >= +checkedAt) {
      const old = binding.snapshot
      if (
        +binding.checkedAt === +checkedAt &&
        Check(reportSchema, old) &&
        isDeepStrictEqual(old, snapshot)
      )
        return
      throw app.httpErrors.conflict('A newer or conflicting report already exists')
    }
    await tx.institution_connector_reports.update({
      where: { credentialId },
      data: {
        snapshot,
        checkedAt,
        ...(binding.controlEnabled &&
        (report.schemaVersion !== 2 || !report.policy.managedHealthChecks)
          ? { controlEnabled: false, requestedAt: null, nextCheckAt: null }
          : {}),
      },
    })
  })
}

export const listConnectors = async (
  app: FastifyInstance,
  institutionId: string,
  canManage = false,
) => {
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
  const coverage = await readCoverage(
    app,
    institutionId,
    bindings.flatMap((b) => {
      const s = b.snapshot
      return Check(reportSchema, s) && s.schemaVersion === 2
        ? (s.snapshots ?? []).map((snapshot) => ({
            key: b.credentialId + ':' + snapshot.kind,
            snapshot,
            credential:
              snapshot.kind === 'directory' ? b.directoryCredentialId : b.thesisCredentialId,
          }))
        : []
    }),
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
      ...(snapshot?.schemaVersion === 2 && snapshot.preparationIssue
        ? { preparationIssue: snapshot.preparationIssue }
        : {}),
      ...(snapshot?.schemaVersion === 2 && snapshot.sourceRevisions
        ? { sourceRevisions: snapshot.sourceRevisions }
        : {}),
      items: snapshot?.items ?? [],
      coverage: ['directory', 'theses'].flatMap(
        (kind) => coverage.get(b.credentialId + ':' + kind) ?? [],
      ),
      ...(snapshot?.schemaVersion === 2 ? { policy: snapshot.policy } : {}),
      ...(((snapshot?.schemaVersion === 2 && snapshot.policy.managedHealthChecks) ||
        b.controlEnabled) &&
      credentialStatus === 'active'
        ? {
            control: {
              canManage,
              enabled: b.controlEnabled,
              intervalMinutes: b.intervalMinutes,
              nextCheckAt: b.nextCheckAt?.toISOString() ?? null,
              requestedAt: b.requestedAt?.toISOString() ?? null,
              dispatchedAt: b.dispatchedAt?.toISOString() ?? null,
            },
          }
        : {}),
      directory: b.directoryCredentialId ? (directory.get(b.directoryCredentialId) ?? null) : null,
      theses: b.thesisCredentialId ? (theses.get(b.thesisCredentialId) ?? null) : null,
    }
  })
  return { code: 0 as const, data: { items } }
}
