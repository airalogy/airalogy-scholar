import { createHmac } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { Prisma } from '../../prisma/generated/client'
import { getConfiguredInstitution } from '../utils/institution-scope'
import { getInstitutionAccessById } from '../utils/permissions'
import { lockMutationScope } from '../utils/advisory-lock'
import { defaultPolicy, type Policy, type Filters, type ChangeInput } from './schema'

export const rosterScope = async (
  app: FastifyInstance,
  slug: string,
  user: string,
): Promise<string> => {
  const inst = await getConfiguredInstitution(app)
  if (slug !== inst.slug) throw app.httpErrors.notFound('Institution not found')
  const access = await getInstitutionAccessById(app, user, inst.id)
  if (
    access.platform_role !== 'platform_admin' &&
    !['admin', 'owner'].includes(access.institution_role ?? '')
  )
    throw app.httpErrors.forbidden()
  return inst.id
}
export const rosterWhere = (f: Filters): Prisma.Sql => Prisma.sql`
 (${f.q ?? ''}='' OR strpos(lower(pn.name),lower(${f.q?.trim() ?? ''}))>0)
 AND (${!f.unit} OR ${f.unit ?? ''}=ANY(r.units)) AND (${!f.unassigned} OR cardinality(r.units)=0)
 AND (${f.queued === undefined} OR r.queued=${f.queued ?? false})
 AND (${!f.code} OR ${f.code ?? ''}=ANY(r.codes))
 AND (${f.hasWorks === undefined} OR (r.works>0)=${f.hasWorks ?? false})
 AND (${f.listed === undefined} OR r.listed=${f.listed ?? false})`
interface Settings {
  revision: number
  policy: Policy
}
export const settings = async (db: Prisma.TransactionClient, id: string): Promise<Settings> => {
  const [row] = await db.$queryRaw<
    Settings[]
  >`SELECT revision,policy FROM institution_roster_settings WHERE "institutionId"=${id}::uuid`
  return row ?? { revision: 0, policy: defaultPolicy }
}
export interface RosterItem {
  id: string
  name: string
  units: string[]
  codes: string[]
  works: number
  listed: boolean
  active: boolean
  linked: boolean
  lifecycle: string
  queued: boolean
  exception: string | null
}
export const listRoster = async (
  app: FastifyInstance,
  id: string,
  f: Filters,
  page: number,
): Promise<{ total: number; items: RosterItem[] }> => {
  const [res] = await app.prisma.$queryRaw<
    Array<{ data: { total: number; items: RosterItem[] } }>
  >(Prisma.sql`
 WITH found AS MATERIALIZED(SELECT r.id,pn.name,r.units,r.codes,r.works,r.listed,r.active,r.lifecycle,r.exception,r.queued,r."scholarId" IS NOT NULL AS linked FROM roster_display r JOIN scholar_person_names pn ON pn.id=r.id AND pn."institutionId"=r."institutionId" WHERE r."institutionId"=${id}::uuid AND ${rosterWhere(f)})
 SELECT jsonb_build_object('total',(SELECT count(*) FROM found),'items',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY name,id) FROM (SELECT * FROM found ORDER BY name,id LIMIT 25 OFFSET ${(page - 1) * 25}) s),'[]')) AS data`)
  return res!.data
}
interface Affected {
  id: string
  listed: boolean
  next: boolean
  queued: boolean
  exception: string | null
}
export const rosterChange = async (
  app: FastifyInstance,
  id: string,
  user: string,
  change: ChangeInput,
  confirmation?: string,
) => {
  if (change.kind === 'policy') {
    const keys = change.policy.groups.map((g) => g.key)
    if (new Set(keys).size !== keys.length) throw app.httpErrors.badRequest('Duplicate group key')
  }
  return app.prisma.$transaction(
    async (tx) => {
      await lockMutationScope(tx, 'institution-identity', id)
      const old = await settings(tx, id)
      if (change.kind === 'policy' && change.expectedRevision !== old.revision)
        throw app.httpErrors.conflict('Rules changed. Reload and preview again.')
      const newPolicy = change.kind === 'policy' ? change.policy : old.policy
      const selecting = change.kind === 'selection'
      const target = !selecting
        ? Prisma.sql`true`
        : 'ids' in change.target
          ? Prisma.sql`r.id IN (${Prisma.join(change.target.ids.map((x) => Prisma.sql`${x}::uuid`))})`
          : rosterWhere(change.target.filter)
      const queue = selecting && (change.mode === 'queue' || change.mode === 'unqueue')
      const mode = selecting ? (change.mode === 'auto' ? null : change.mode) : null
      const affected = Prisma.sql`SELECT r.id,r.listed,r.exception,r.queued,
    roster_listed(${JSON.stringify(newPolicy)}::jsonb,r.codes,r.works,r."scholarId" IS NOT NULL,r.active,
    CASE WHEN ${selecting && !queue} THEN ${mode}::text ELSE r.exception END) AS next
    FROM roster_display r JOIN scholar_person_names pn ON pn.id=r.id AND pn."institutionId"=r."institutionId" WHERE r."institutionId"=${id}::uuid AND ${target} ORDER BY r.id ${selecting ? Prisma.sql`LIMIT 5001` : Prisma.empty}`
      // Only bounded exception batches need IDs in application memory. Rule previews return totals and a fingerprint.
      const [summary] = await tx.$queryRaw<
        Array<{ matched: number; added: number; removed: number; digest: string; rows: Affected[] }>
      >(Prisma.sql`
        WITH delta AS (${affected}) SELECT count(*)::int AS matched, count(*) FILTER (WHERE NOT listed AND next)::int AS added,
        count(*) FILTER (WHERE listed AND NOT next)::int AS removed,
        encode(sha256(convert_to(coalesce(string_agg(to_jsonb(d)::text, ',' ORDER BY id),''),'UTF8')),'hex') AS digest,
        ${selecting && confirmation !== undefined ? Prisma.sql`coalesce(jsonb_agg(to_jsonb(d) ORDER BY id),'[]'::jsonb)` : Prisma.sql`'[]'::jsonb`} AS rows FROM delta d`)
      const { matched, added, removed, digest, rows } = summary!
      if (selecting && 'ids' in change.target && matched !== change.target.ids.length)
        throw app.httpErrors.badRequest('Selection is no longer available')
      if (selecting && matched > 5000)
        throw app.httpErrors.badRequest('Narrow the selection to at most 5000 people')
      const token = createHmac('sha256', app.config.JWT_SECRET)
        .update(JSON.stringify([id, user, old.revision, change, digest]))
        .digest('hex')
      const impact = {
        matched,
        added,
        removed,
        unchanged: matched - added - removed,
        revision: old.revision,
        token,
      }
      if (confirmation === undefined) return impact
      if (confirmation !== token)
        throw app.httpErrors.conflict('Selection or rules changed. Preview again.')
      if (selecting && !matched) throw app.httpErrors.badRequest('Empty selection')
      const revision = old.revision + 1
      await tx.$executeRaw`INSERT INTO institution_roster_settings ("institutionId",revision,policy) VALUES (${id}::uuid,${revision},${JSON.stringify(newPolicy)}::jsonb) ON CONFLICT ("institutionId") DO UPDATE SET revision=EXCLUDED.revision,policy=EXCLUDED.policy`
      if (selecting) {
        const ids = rows.map((r) => r.id)
        if (queue)
          await tx.$executeRaw`INSERT INTO institution_roster_exceptions ("institutionId","personId",queued) SELECT ${id}::uuid,person,${change.mode === 'queue'} FROM unnest(${ids}::uuid[]) person ON CONFLICT ("institutionId","personId") DO UPDATE SET queued=EXCLUDED.queued`
        else
          await tx.$executeRaw`INSERT INTO institution_roster_exceptions ("institutionId","personId",mode) SELECT ${id}::uuid,person,${mode} FROM unnest(${ids}::uuid[]) person ON CONFLICT ("institutionId","personId") DO UPDATE SET mode=EXCLUDED.mode`
      }
      const audit = {
        change,
        added,
        removed,
        matched,
        ...(selecting
          ? { previous: rows.map((r) => [r.id, r.exception, r.queued]) }
          : { previous: old.policy }),
      }
      await tx.$executeRaw`INSERT INTO institution_roster_events ("institutionId",revision,"actorId",change) VALUES (${id}::uuid,${revision},${user}::uuid,${JSON.stringify(audit)}::jsonb)`
      return { ...impact, revision }
    },
    { isolationLevel: 'Serializable', timeout: 30000 },
  )
}
