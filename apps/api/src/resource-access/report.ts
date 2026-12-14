import { Prisma } from '../../prisma/generated/client'
import { Type, type Static } from 'typebox'
import { Policy, readPolicy } from './policy'

export const Filters = Type.Object(
  {
    days: Type.Integer({ minimum: 1, maximum: 90 }),
    kind: Type.Union([Type.Literal('all'), Type.Literal('paper'), Type.Literal('thesis')]),
    view: Type.Union([
      Type.Literal('accounts'),
      Type.Literal('resources'),
      Type.Literal('alerts'),
      Type.Literal('history'),
      Type.Literal('overview'),
    ]),
    offset: Type.Integer({ minimum: 0, maximum: 10000000 }),
    q: Type.Optional(Type.String({ maxLength: 100 })),
  },
  { additionalProperties: false },
)
const metrics = {
  previews: Type.Integer(),
  downloads: Type.Integer(),
  files: Type.Integer(),
  readers: Type.Integer(),
  blocked: Type.Integer(),
  warnings: Type.Integer(),
}
const nullable = Type.Union([Type.String(), Type.Null()])
export const Report = Type.Object({
  manage: Type.Boolean(),
  revision: Type.Integer(),
  settings: Type.Union([Policy, Type.Null()]),
  summary: Type.Object(metrics),
  total: Type.Integer(),
  items: Type.Array(
    Type.Object({
      ...metrics,
      id: Type.String(),
      label: Type.String(),
      detail: Type.String(),
      last: Type.String(),
      signal: nullable,
      cooldown: nullable,
      action: nullable,
      until: nullable,
      version: Type.Integer(),
    }),
  ),
  history: Type.Array(
    Type.Object({
      id: Type.Integer(),
      actor: Type.String(),
      target: nullable,
      action: Type.String(),
      reason: Type.String(),
      until: nullable,
      at: Type.String(),
    }),
  ),
  trend: Type.Array(
    Type.Object({
      date: Type.String(),
      previews: Type.Integer(),
      downloads: Type.Integer(),
      blocked: Type.Integer(),
    }),
  ),
})
type Output = Static<typeof Report>
type Summary = Output['summary']
const counts = Prisma.sql`
 count(*) FILTER(WHERE ok AND access_type='preview')::int AS previews,
 count(*) FILTER(WHERE ok AND access_type='download')::int AS downloads,
 count(DISTINCT "ossFileId") FILTER(WHERE ok)::int AS files,
 count(DISTINCT "userId") FILTER(WHERE ok)::int AS readers,
 count(*) FILTER(WHERE outcome='blocked')::int AS blocked,
 count(*) FILTER(WHERE signal='warning')::int AS warnings`

export const report = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  manage: boolean,
  query: Static<typeof Filters>,
): Promise<Output> => {
  const { revision, settings } = await readPolicy(tx, institutionId)
  const { days, kind, offset, view } = query
  const start = new Date(Date.now() - days * 86400000)
  const base = Prisma.sql`WITH events AS (
   SELECT a.*, a.outcome IN ('served','legacy') AS ok, f.prefix,f.original_name
   FROM file_access_audits a JOIN oss_files f ON a."ossFileId"=f.id
   WHERE a."institutionId"=${institutionId}::uuid AND a."createdAt">=${start}
     AND f.prefix IN ('scholar/papers','scholar/theses')
     AND (f."institutionId" IS NULL OR f."institutionId"=a."institutionId")
     ${kind === 'all' ? Prisma.empty : Prisma.sql`AND f.prefix=${kind === 'paper' ? 'scholar/papers' : 'scholar/theses'}`}
 )`
  const [summary] = await tx.$queryRaw<Summary[]>(Prisma.sql`${base} SELECT ${counts} FROM events`)
  const trend = await tx.$queryRaw<Output['trend']>(Prisma.sql`${base}
 SELECT to_char("createdAt",'YYYY-MM-DD') AS date,
 count(*) FILTER(WHERE ok AND access_type='preview')::int AS previews,
 count(*) FILTER(WHERE ok AND access_type='download')::int AS downloads,
 count(*) FILTER(WHERE outcome='blocked')::int AS blocked
 FROM events GROUP BY 1 ORDER BY 1`)
  const result: Output = {
    manage,
    revision,
    settings: manage ? settings : null,
    summary: summary!,
    trend,
    items: [],
    total: 0,
    history: [],
  }
  if (!manage || view === 'overview') return result
  if (view === 'history') {
    const rows = await tx.$queryRaw<
      (Omit<Output['history'][number], 'at' | 'until'> & {
        at: Date
        until: Date | null
        total: number
      })[]
    >`
     SELECT a.id,a.action,a.reason,a."createdAt" AS at,a.until,coalesce(scholar_account_name(a."institutionId",u.id),'—') AS actor,scholar_account_name(a."institutionId",t.id) AS target,count(*) OVER()::int AS total
     FROM resource_access_actions a LEFT JOIN users u ON a."actorId"=u.id LEFT JOIN users t ON a."targetId"=t.id
     WHERE a."institutionId"=${institutionId}::uuid AND a."createdAt">=${start}
     ORDER BY a.id DESC LIMIT 20 OFFSET ${offset}`
    result.total = rows[0]?.total ?? 0
    result.history = rows.map((r) => ({
      ...r,
      at: r.at.toISOString(),
      until: r.until?.toISOString() ?? null,
    }))
    return result
  }
  const resource = view === 'resources'
  const field = resource ? Prisma.sql`"ossFileId"` : Prisma.sql`"userId"`
  const text = (query.q ?? '').trim()
  type Row = Omit<Output['items'][number], 'last' | 'until' | 'cooldown'> & {
    last: Date
    until: Date | null
    cooldown: Date | null
    changed: Date | null
    started: Date | null
    total: number
  }
  const rows = await tx.$queryRaw<Row[]>(Prisma.sql`${base}, grouped AS (
   SELECT ${field} AS id,${counts},max("createdAt") AS last,max(prefix) AS prefix,max(original_name) AS filename,
     max("cooldownUntil") AS cooldown, max("createdAt") FILTER (WHERE "cooldownUntil" IS NOT NULL) AS started,
     (array_agg(signal ORDER BY "createdAt" DESC) FILTER(WHERE signal IS NOT NULL AND signal<>'cooling'))[1] AS signal
   FROM events GROUP BY 1
 ), labeled AS (
   SELECT g.*,${
     resource
       ? Prisma.sql`
     coalesce((SELECT v.title FROM degree_thesis_versions v JOIN degree_theses t ON v."thesisId"=t.id
         WHERE v."fileId"=g.id AND t."institutionId"=${institutionId}::uuid ORDER BY v.version_number DESC LIMIT 1),
       (SELECT p.title FROM paper_submissions s JOIN papers p ON s."paperId"=p.id WHERE s.oss_file_id=g.id
         AND s."institutionId"=${institutionId}::uuid LIMIT 1),g.filename) AS label,
       CASE WHEN prefix='scholar/theses' THEN 'thesis' ELSE 'paper' END AS detail`
       : Prisma.sql`scholar_account_name(${institutionId}::uuid,u.id) AS label,u.username AS detail`
   }
   FROM grouped g ${resource ? Prisma.empty : Prisma.sql`JOIN users u ON u.id=g.id`}
   ${view === 'alerts' ? Prisma.sql`WHERE g.blocked>0 OR g.warnings>0` : Prisma.empty}
 )
 SELECT l.*,x.action,x.until,coalesce(x.id,0) AS version,x."createdAt" AS changed,count(*) OVER()::int AS total
 FROM labeled l LEFT JOIN LATERAL (
   SELECT a.id,a.action,a.until,a."createdAt" FROM resource_access_actions a
    WHERE a."institutionId"=${institutionId}::uuid AND a."targetId"=l.id AND ${!resource} ORDER BY id DESC LIMIT 1
 ) x ON true
 WHERE position(lower(${text}) in lower(l.label||' '||l.detail))>0
 ORDER BY ${view === 'alerts' ? Prisma.sql`l.blocked DESC,l.warnings DESC,` : Prisma.empty} (l.previews+l.downloads) DESC,l.last DESC,l.id
 LIMIT 20 OFFSET ${offset}`)
  result.total = rows[0]?.total ?? 0
  result.items = rows.map((r) => ({
    id: r.id,
    label: r.label,
    detail: r.detail,
    previews: r.previews,
    downloads: r.downloads,
    blocked: r.blocked,
    warnings: r.warnings,
    readers: r.readers,
    files: r.files,
    signal: r.signal,
    action: r.action,
    version: r.version,
    last: r.last.toISOString(),
    until: r.until?.toISOString() ?? null,
    cooldown:
      r.started && (!r.changed || r.started > r.changed)
        ? (r.cooldown?.toISOString() ?? null)
        : null,
  }))
  return result
}
