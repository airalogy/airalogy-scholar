import { Type, type Static } from 'typebox'
import type { FastifyInstance } from 'fastify'

const count = Type.Integer({ minimum: 0, maximum: 2147483647 })
// Counts use canonical directory rows or distinct thesis archive references, never raw feed totals.
export const revisionSchema = Type.Object(
  {
    kind: Type.Union([Type.Literal('directory'), Type.Literal('theses')]),
    revision: Type.String({ pattern: '^[a-f0-9]{64}$' }),
    observedAt: Type.String({ format: 'date-time' }),
  },
  { additionalProperties: false },
)
export const snapshotSchema = Type.Object(
  {
    kind: Type.Union([Type.Literal('directory'), Type.Literal('theses')]),
    sourceRevision: Type.Optional(Type.String({ pattern: '^[a-f0-9]{64}$' })),
    batchKey: Type.String({ pattern: '^[a-f0-9]{64}$' }),
    observedAt: Type.String({ format: 'date-time' }),
    total: count,
    held: count,
    omitted: count,
  },
  { additionalProperties: false },
)
export type Snapshot = Static<typeof snapshotSchema>
export const coverageSchema = Type.Object({
  ...snapshotSchema.properties,
  verified: Type.Union([count, Type.Null()]),
  pending: Type.Union([count, Type.Null()]),
  runId: Type.Union([Type.String(), Type.Null()]),
  state: Type.Union([
    Type.Literal('unknown'),
    Type.Literal('empty'),
    Type.Literal('not_started'),
    Type.Literal('staging'),
    Type.Literal('awaiting'),
    Type.Literal('preview_only'),
    Type.Literal('failed'),
    Type.Literal('partial'),
    Type.Literal('complete'),
  ]),
})
interface Evidence {
  verified: number
  pending: number
  status?: string
  runId?: string
}
export const reconcile = (
  s: Snapshot,
  evidence: Evidence | null,
): Static<typeof coverageSchema> => {
  const candidates = s.total - s.held - s.omitted
  const unknown = { ...s, verified: null, pending: null, runId: null, state: 'unknown' as const }
  if (!evidence || candidates < 0 || evidence.verified + evidence.pending > candidates)
    return unknown
  const { verified, pending, status } = evidence
  const state =
    status === 'preview_only'
      ? 'preview_only'
      : !s.total
        ? 'empty'
        : verified === s.total
          ? 'complete'
          : status === 'failed'
            ? 'failed'
            : verified
              ? 'partial'
              : s.held || pending
                ? 'awaiting'
                : status === 'staging'
                  ? 'staging'
                  : 'not_started'
  return { ...s, verified, pending, state, runId: evidence.runId ?? null }
}
interface Binding {
  key: string
  credential: string | null
  snapshot: Snapshot
}
export const readCoverage = async (
  app: FastifyInstance,
  institutionId: string,
  items: Binding[],
) => {
  const dirs = items.filter((i) => i.credential && i.snapshot.kind === 'directory')
  const theses = items.filter((i) => i.credential && i.snapshot.kind === 'theses')
  const [runs, drafts, writer] = await Promise.all([
    dirs.length
      ? app.prisma.institution_directory_runs.findMany({
          where: {
            institutionId,
            OR: dirs.map((i) => ({
              credentialId: i.credential,
              idempotencyKey: 'snapshot:' + i.snapshot.batchKey,
            })),
          },
          select: {
            credentialId: true,
            idempotencyKey: true,
            expectedRows: true,
            writerRevision: true,
            sourceId: true,
            sequence: true,
            source: { select: { enabled: true, lastSequence: true } },
            status: true,
            id: true,
          },
        })
      : [],
    theses.length
      ? app.prisma.$queryRaw<{ notes: string; n: number }[]>`
      SELECT notes, count(DISTINCT "caseId")::int AS n FROM content_review_actions
      WHERE "institutionId"=${institutionId}::uuid AND action='import_receipt'
      AND notes=ANY(${theses.map((i) => 'snapshot:' + i.credential + ':' + i.snapshot.batchKey)}::text[])
      GROUP BY notes`
      : [],
    dirs.length
      ? app.prisma.institution_directory_writers.findUnique({
          where: { institutionId },
          select: { sourceId: true, credentialId: true, revision: true },
        })
      : null,
  ])
  return new Map(
    items.map((i) => {
      const s = i.snapshot
      let ev: Evidence | null = i.credential ? { verified: 0, pending: 0 } : null
      if (ev && s.kind === 'directory') {
        const run = runs.find(
          (r) => r.credentialId === i.credential && r.idempotencyKey === 'snapshot:' + s.batchKey,
        )
        const previewOnly =
          run &&
          ['validated', 'needs_confirmation'].includes(run.status) &&
          (!writer ||
            !run.source.enabled ||
            run.source.lastSequence >= run.sequence ||
            run.writerRevision !== writer.revision ||
            run.sourceId !== writer.sourceId ||
            run.credentialId !== writer.credentialId)
        if (run)
          ev =
            run.expectedRows !== s.total - s.held - s.omitted
              ? null
              : {
                  verified: run.status === 'applied' ? run.expectedRows : 0,
                  pending:
                    !previewOnly && ['validated', 'needs_confirmation'].includes(run.status)
                      ? run.expectedRows
                      : 0,
                  runId: run.id,
                  status: previewOnly ? 'preview_only' : run.status,
                }
      } else if (ev)
        ev.verified =
          drafts.find((d) => d.notes === 'snapshot:' + i.credential + ':' + s.batchKey)?.n ?? 0
      return [i.key, reconcile(s, ev)] as const
    }),
  )
}
