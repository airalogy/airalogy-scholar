import type { FastifyInstance } from 'fastify'
// Only presentation reads use these projections. Never use a name for identity matching,
// access control, a public byline or to overwrite the upstream directory record.
type Institution = string | { slug: string }
const scope = (
  institution: Institution,
): { institutionId: string } | { institution: { slug: string } } =>
  typeof institution === 'string'
    ? { institutionId: institution }
    : { institution: { slug: institution.slug } }

interface MembershipName {
  displayName: string | null
}
interface PersonName {
  name: string
  user?: { institution_memberships: MembershipName[] } | null
}
interface AccountName {
  name: string
  institution_memberships?: MembershipName[]
  linked_institution_people?: Array<{ name: string }>
}

export const institutionName = (
  override: string | null | undefined,
  person: string | null | undefined,
  account: string,
): string => override?.trim() || person?.trim() || account

const membershipNames = (institution: Institution) =>
  ({
    institution_memberships: { where: scope(institution), select: { displayName: true } },
  }) as const
export const personNameFields = (institutionId: string) =>
  ({
    name: true,
    user: { select: membershipNames(institutionId) },
  }) as const
export const accountNames = (institution: Institution) =>
  ({
    ...membershipNames(institution),
    linked_institution_people: { where: scope(institution), select: { name: true } },
  }) as const
export const personName = (person: PersonName): string =>
  institutionName(person.user?.institution_memberships[0]?.displayName, person.name, person.name)
export const accountName = (user: AccountName): string =>
  institutionName(
    user.institution_memberships?.[0]?.displayName,
    user.linked_institution_people?.[0]?.name,
    user.name,
  )
export const personSummary = (
  person: PersonName & { id: string },
): { id: string; name: string } => ({ id: person.id, name: personName(person) })
export const currentAccountName = async (app: FastifyInstance, id: string): Promise<string> => {
  const user = await app.prisma.users.findUniqueOrThrow({
    where: { id },
    select: { name: true, ...accountNames(app.deployment.institution) },
  })
  return accountName(user)
}
