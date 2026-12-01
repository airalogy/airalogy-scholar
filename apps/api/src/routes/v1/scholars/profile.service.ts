import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../../../prisma/generated/client'
import { activeAppointmentWhere, userAdmitted } from '../../../directory/policy'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { lockMutationScope } from '../../../utils/advisory-lock'
import { loadDirectoryUnits, type DirectoryUnit } from '../../../utils/scholar-directory-units'
import { profileFields, type ProfileBody, type ProfileData } from './profile.schema'

type Tx = Prisma.TransactionClient
type Research = ProfileData['research']
interface UnitSnapshot {
  id: string
  name: string
}
interface Overrides {
  title?: string
  bio?: string
  units?: UnitSnapshot[]
  research?: Research
}
interface Basics {
  title: string | null
  bio: string | null
  college: string[]
  research_directions: Research
  unitKeys: string[] | null
  overrides: Overrides
  revision: number
  sourceTitle: string | null
  sourceBio: string | null
  sourceUnits: string[]
  sourceResearch: Research
}
const directions = (value: unknown): Research =>
  Array.isArray(value)
    ? value.flatMap((item: unknown) => {
        if (
          !item ||
          typeof item !== 'object' ||
          !('name' in item) ||
          typeof item.name !== 'string' ||
          !item.name.trim()
        )
          return []
        return [
          {
            name: item.name,
            description:
              'description' in item && typeof item.description === 'string' ? item.description : '',
          },
        ]
      })
    : []

const readBasics = async (
  tx: Tx,
  institutionId: string,
  id: string,
): Promise<Basics | undefined> => {
  const [row] = await tx.$queryRaw<Basics[]>`
    SELECT b.*, s.title AS "sourceTitle", s.bio AS "sourceBio", s.college AS "sourceUnits",
      s.research_directions AS "sourceResearch" FROM institution_scholar_public_basics b
      JOIN scholars s ON s.id=b."scholarId" WHERE b."institutionId"=${institutionId}::uuid AND b."scholarId"=${id}::uuid`
  return (
    row && {
      ...row,
      college: row.college ?? [],
      sourceUnits: row.sourceUnits ?? [],
      research_directions: directions(row.research_directions),
      sourceResearch: directions(row.sourceResearch),
    }
  )
}
const assertEditor = async (
  app: FastifyInstance,
  tx: Tx,
  institutionId: string,
  userId: string,
): Promise<void> => {
  const [user, membership, person] = await Promise.all([
    tx.users.findUnique({
      where: { id: userId },
      select: { platform_role: true, administratorAccessExpiresAt: true },
    }),
    tx.institution_memberships.findUnique({
      where: { institutionId_userId: { institutionId, userId } },
      select: { role: true },
    }),
    tx.institution_people.findUnique({
      where: { institutionId_userId: { institutionId, userId } },
      select: { is_active: true, manually_suspended: true, lifecycle_status: true },
    }),
  ])
  const platform = user?.platform_role === 'platform_admin'
  if (
    !user ||
    (user.administratorAccessExpiresAt && user.administratorAccessExpiresAt <= new Date()) ||
    (!platform && membership?.role !== 'admin' && membership?.role !== 'owner') ||
    (person &&
      (!person.is_active || person.manually_suspended || person.lifecycle_status !== 'active')) ||
    (!(platform && !person) && !(await userAdmitted(tx, institutionId, userId)))
  ) {
    throw app.httpErrors.forbidden('Current institution administrator access required')
  }
}
const selectedIds = (row: Basics, catalog: DirectoryUnit[]): string[] => {
  if (row.unitKeys) return row.unitKeys.filter((k) => k.startsWith('org:')).map((k) => k.slice(4))
  const byName = new Map(catalog.filter((u) => u.matchable).map((u) => [u.name, u.id.slice(4)]))
  return [...new Set(row.college.flatMap((label) => byName.get(label.trim()) ?? []))]
}
const buildEditor = (
  row: Basics,
  catalog: DirectoryUnit[],
  officialUnits: string[],
): ProfileData => {
  const names = new Map(catalog.map((u) => [u.id, u.name]))
  const unitIds = selectedIds(row, catalog)
  // Include imported values even underneath a manual override: releasing it must not apply a stale source.
  const version = createHash('sha256')
    .update(
      JSON.stringify([
        row.revision,
        row.title,
        row.bio,
        row.college,
        unitIds,
        row.research_directions,
        row.sourceTitle,
        row.sourceBio,
        row.sourceUnits,
        row.sourceResearch,
      ]),
    )
    .digest('hex')
  return {
    title: row.title ?? '',
    bio: row.bio ?? '',
    research: row.research_directions,
    version,
    unitNames: row.college,
    unitIds,
    manual: Object.keys(row.overrides),
    officialUnits,
    options: catalog
      .map((u) => ({
        id: u.id.slice(4),
        label: [...u.ancestors]
          .reverse()
          .map((id) => names.get(id))
          .join(' / '),
      }))
      .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id)),
  }
}
export const basicProfile = async (
  app: FastifyInstance,
  id: string,
  actorId: string,
  body?: ProfileBody,
): Promise<{ code: 0; data: ProfileData }> => {
  const { id: institutionId } = await getConfiguredInstitution(app)
  return app.prisma.$transaction(async (tx) => {
    if (body) await lockMutationScope(tx, 'institution-identity', institutionId)
    await assertEditor(app, tx, institutionId, actorId)
    const row = await readBasics(tx, institutionId, id)
    if (!row) throw app.httpErrors.notFound('Scholar is not part of this institution')
    const [catalog, appointments] = await Promise.all([
      loadDirectoryUnits(tx, institutionId),
      tx.institution_org_appointments.findMany({
        where: {
          ...activeAppointmentWhere(),
          institutionId,
          person: { scholarId: id, institutionId },
          directorySourceId: { not: null },
          position: { institutionId, is_active: true, node: { institutionId, is_active: true } },
        },
        select: { position: { select: { node: { select: { name: true } } } } },
      }),
    ])
    const official = [...new Set(appointments.map((a) => a.position.node.name))].sort()
    const current = buildEditor(row, catalog, official)
    if (!body) return { code: 0, data: current }
    if (body.version !== current.version)
      throw app.httpErrors.conflict('Profile changed; reload before saving')
    const next = { ...row.overrides }
    const changes: Record<string, Prisma.InputJsonValue> = {}
    const byId = new Map(catalog.map((u) => [u.id.slice(4), u.name]))
    const effective = {
      title: current.title,
      bio: current.bio,
      research: current.research,
      units: current.unitNames,
    }
    const source = {
      title: row.sourceTitle ?? '',
      bio: row.sourceBio ?? '',
      research: row.sourceResearch,
      units: row.sourceUnits,
    }
    for (const key of profileFields) {
      const value = body.changes[key]
      if (value === undefined) continue
      if (value === null) {
        if (!(key in next)) continue
        delete next[key]
      } else if (key === 'units' && body.changes.units) {
        const items = body.changes.units.map((id) => {
          const name = byId.get(id)
          if (!name) throw app.httpErrors.badRequest('Select an active unit from this institution')
          return { id, name }
        })
        if (
          JSON.stringify(items.map((u) => u.id)) === JSON.stringify(current.unitIds) &&
          current.unitIds.length === current.unitNames.length
        )
          continue
        next.units = items
      } else if (key === 'research' && body.changes.research) {
        const items = body.changes.research.map((r) => ({
          name: r.name.trim(),
          description: r.description.trim(),
        }))
        if (JSON.stringify(items) === JSON.stringify(current.research)) continue
        next.research = items
      } else if ((key === 'title' || key === 'bio') && typeof value === 'string') {
        if (value.trim() === current[key]) continue
        next[key] = value.trim()
      }
      const after =
        value === null ? source[key] : key === 'units' ? next.units?.map((u) => u.name) : next[key]
      changes[key] = {
        before: effective[key],
        after: after ?? '',
        wasManual: key in row.overrides,
        isManual: key in next,
        ...(key === 'units'
          ? {
              beforeIds: current.unitIds,
              afterIds:
                next.units?.map((u) => u.id) ??
                selectedIds({ ...row, college: row.sourceUnits, unitKeys: null }, catalog),
            }
          : {}),
      } as Prisma.InputJsonValue
    }
    if (Object.keys(changes).length === 0) return { code: 0, data: current }
    await tx.institution_scholar_profile_revisions.create({
      data: {
        institutionId,
        scholarId: id,
        actorId,
        revision: row.revision + 1,
        overrides: next as Prisma.InputJsonObject,
        changes,
      },
    })
    const updated = await readBasics(tx, institutionId, id)
    if (!updated) throw app.httpErrors.conflict('Scholar mapping changed')
    return { code: 0, data: buildEditor(updated, catalog, official) }
  })
}
