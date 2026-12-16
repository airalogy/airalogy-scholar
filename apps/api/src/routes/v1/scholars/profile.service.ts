import type { Affiliation } from '../../../utils/scholar-affiliations'
import { createHash } from 'node:crypto'
import { normalizePinyin, validReading } from '../../../utils/scholar-pinyin'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../../../prisma/generated/client'
import { activeAppointmentWhere, userAdmitted } from '../../../directory/policy'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { lockMutationScope } from '../../../utils/advisory-lock'
import { loadDirectoryUnits, type DirectoryUnit } from '../../../utils/scholar-directory-units'
import { profileFields, type ProfileBody, type ProfileData } from './profile.schema'

type Tx = Prisma.TransactionClient
type Research = ProfileData['research']
interface UnitSnapshot extends Affiliation {
  id: string | null
}
interface Overrides {
  pinyin?: string
  pinyinFor?: string
  title?: string
  bio?: string
  units?: UnitSnapshot[]
  research?: Research
}
interface Basics {
  name: string
  sourcePinyin: string
  sourceLetter: string | null
  letter: string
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
  affiliations: Affiliation[]
  sourceAffiliations: Affiliation[]
  affiliationSources: Record<string, string>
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
    SELECT b.*, s.name, coalesce(s.name_pinyin, '') AS "sourcePinyin",
      s.letter_index AS "sourceLetter", n.letter,
      s.title AS "sourceTitle", s.bio AS "sourceBio",
      s.research_directions AS "sourceResearch" FROM institution_scholar_public_basics b
      JOIN scholars s ON s.id=b."scholarId"
      JOIN institution_scholar_name_index n USING ("institutionId","scholarId")
      WHERE b."institutionId"=${institutionId}::uuid AND b."scholarId"=${id}::uuid`
  if (row && row.overrides.pinyinFor !== row.name) {
    delete row.overrides.pinyin
    delete row.overrides.pinyinFor
  }
  return (
    row && {
      ...row,
      college: row.college ?? [],
      sourceUnits: row.sourceAffiliations.map((item) => item.name),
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
  const displayUnits = row.affiliations.map((unit, index) => {
    const key = row.unitKeys?.[index]
    const match = key
      ? catalog.find((u) => u.id === key)
      : catalog.find((u) => u.matchable && u.name === unit.name)
    return { ...unit, id: match ? match.id.slice(4) : 'keep:' + index }
  })
  const importedUnits = row.sourceAffiliations.map((unit) => ({
    ...unit,
    sourceUrl: Object.hasOwn(row.affiliationSources, unit.name)
      ? row.affiliationSources[unit.name]
      : undefined,
  }))
  // Include imported values even underneath a manual override: releasing it must not apply a stale source.
  const version = createHash('sha256')
    .update(
      JSON.stringify([
        row.revision,
        row.name,
        row.sourcePinyin,
        row.sourceLetter,
        row.letter,
        row.title,
        row.bio,
        row.college,
        unitIds,
        row.research_directions,
        row.sourceTitle,
        row.sourceBio,
        displayUnits,
        importedUnits,
        row.sourceResearch,
      ]),
    )
    .digest('hex')
  return {
    pinyin: row.overrides.pinyin ?? row.sourcePinyin,
    letter: row.letter,
    title: row.title ?? '',
    bio: row.bio ?? '',
    research: row.research_directions,
    version,
    unitNames: row.college,
    displayUnits,
    importedUnits,
    unitIds,
    manual: profileFields.filter((key) => key in row.overrides),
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
      pinyin: current.pinyin,
      title: current.title,
      bio: current.bio,
      research: current.research,
      units: current.unitNames,
    }
    const source = {
      pinyin: row.sourcePinyin,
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
        if (key === 'pinyin') delete next.pinyinFor
      } else if (key === 'pinyin' && typeof value === 'string') {
        const reading = normalizePinyin(value)
        if (!validReading(row.name, reading))
          throw app.httpErrors.badRequest('Provide one pinyin syllable per Chinese character')
        if (reading === current.pinyin && current.letter === reading[0]?.toUpperCase()) continue
        next.pinyin = reading
        next.pinyinFor = row.name
      } else if (key === 'units' && body.changes.units) {
        const items: UnitSnapshot[] = body.changes.units.map((input) => {
          const id = typeof input === 'string' ? input : input.id
          const retained = current.displayUnits.find((unit) => unit.id === id)
          const name = byId.get(id) ?? retained?.name
          if (!name) throw app.httpErrors.badRequest('Select an active unit from this institution')
          const role = typeof input === 'string' ? (retained?.role ?? 'unspecified') : input.role
          return { id: id.startsWith('keep:') ? null : id, name, role }
        })
        if (
          new Set(items.map((item) => item.name)).size !== items.length ||
          items.filter((item) => item.role === 'primary').length > 1
        )
          throw app.httpErrors.badRequest(
            'Select distinct units with at most one primary affiliation',
          )
        if (
          items.length === current.displayUnits.length &&
          items.every((item, index) => {
            const before = current.displayUnits[index]
            return (
              item.name === before.name &&
              item.role === before.role &&
              (item.id ?? 'keep:' + index) === before.id
            )
          })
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
              beforeAffiliations: row.affiliations,
              afterAffiliations: next.units ?? row.sourceAffiliations,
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
