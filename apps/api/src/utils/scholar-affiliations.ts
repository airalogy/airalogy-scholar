import { Type, type Static } from 'typebox'
import type { Prisma } from '../../prisma/generated/client'

export const roleSchema = Type.Union([
  Type.Literal('unspecified'),
  Type.Literal('primary'),
  Type.Literal('joint'),
])
export const publicAffiliation = Type.Object({ name: Type.String(), role: roleSchema })
export const inputAffiliation = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 100, pattern: '\\S' }),
    role: roleSchema,
    source_url: Type.Optional(Type.String({ maxLength: 1024, pattern: '^https://' })),
  },
  { additionalProperties: false },
)
export type Affiliation = Static<typeof publicAffiliation>
type Input = Static<typeof inputAffiliation>

interface ImportedAffiliation extends Affiliation {
  sourceUrl: string | null
  ordinal: number
}

const unitKey = (value: string): string => value.trim().normalize('NFKC').toLowerCase()

const validateRoles = (items: Affiliation[]): void => {
  if (items.filter((item) => item.role === 'primary').length > 1)
    throw new Error('Only one primary display affiliation is allowed')
}

export const normalizeAffiliations = (items: Input[]): ImportedAffiliation[] => {
  validateRoles(items)
  const names = new Set<string>()
  return items.map((item, ordinal) => {
    const name = item.name.trim()
    const key = unitKey(name)
    if (!name || names.has(key)) throw new Error('Affiliation names must be non-empty and unique')
    names.add(key)
    if (item.source_url !== undefined) {
      const url = URL.canParse(item.source_url) ? new URL(item.source_url) : null
      if (
        !url ||
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.href.length > 1024
      )
        throw new Error('Use a public HTTPS source without credentials, query or fragment')
    }
    return { name, role: item.role, sourceUrl: item.source_url ?? null, ordinal }
  })
}

// Normal feeds replace their own snapshot only. Enrichment can only add rows;
// even an explicit conflict must be reviewed instead of rewriting existing evidence.
export const saveAffiliations = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
  scholarId: string,
  items: Input[],
  appendOnly: boolean,
): Promise<boolean> => {
  const scope = { institutionId, scholarId }
  const current = await tx.institution_scholar_affiliations.findMany({
    where: scope,
    orderBy: { ordinal: 'asc' },
    select: { name: true, role: true, sourceUrl: true, ordinal: true },
  })
  let incoming = normalizeAffiliations(items)
  if (appendOnly) {
    incoming = incoming
      .filter((item) => {
        const previous = current.find((row) => unitKey(row.name) === unitKey(item.name))
        if (!previous) return true
        if (previous.name !== item.name || previous.role !== item.role)
          throw new Error('Conflicting affiliation; review before replacing')
        return false
      })
      .map((item, index) => ({ ...item, ordinal: current.length + index }))
    if (incoming.length === 0) return false
    if (
      current.length + incoming.length > 20 ||
      [...current, ...incoming].filter((a) => a.role === 'primary').length > 1
    )
      throw new Error('Appending would exceed the affiliation or primary role limit')
  } else {
    if (
      current.length === incoming.length &&
      current.every(
        (row, i) =>
          row.name === incoming[i].name &&
          row.role === incoming[i].role &&
          row.sourceUrl === incoming[i].sourceUrl,
      )
    )
      return false
    await tx.institution_scholar_affiliations.deleteMany({ where: scope })
  }
  if (incoming.length)
    await tx.institution_scholar_affiliations.createMany({
      data: incoming.map((item) => ({ ...scope, ...item })),
    })
  return true
}
