import type { FastifyInstance } from 'fastify'
import type { Prisma } from '../../../prisma/generated/client'
import { pinyinQuery } from '../../utils/scholar-pinyin'
import {
  getAcademicSubjectDescendantIds,
  normalizeAcademicSubjectName,
} from '../../utils/academic-subjects'

export interface ScholarFilterInput {
  q?: string
  college?: string
  subject?: string
  subject_id?: string
  letter?: string
  institution_slug?: string
}

export type ScholarFilterDimension = 'college' | 'subject' | 'letter'

export const resolveScholarScopeInstitutionId = async (
  fastify: FastifyInstance,
  requestedSlug?: string,
): Promise<string | null> => {
  const effectiveSlug = fastify.deployment.institution.slug
  if (requestedSlug && requestedSlug !== effectiveSlug) {
    throw fastify.httpErrors.forbidden(
      'This deployment is restricted to its configured institution',
    )
  }
  const institution = await fastify.prisma.institutions.findUnique({
    where: { slug: effectiveSlug },
    select: { id: true },
  })
  if (!institution) {
    throw fastify.httpErrors.notFound('Institution not found')
  }
  return institution.id
}

export const buildScholarWhere = async (
  fastify: FastifyInstance,
  query: ScholarFilterInput,
  options: {
    institutionId?: string | null
    omit?: ScholarFilterDimension
  } = {},
): Promise<Prisma.scholarsWhereInput> => {
  const and: Prisma.scholarsWhereInput[] = []
  const institutionId =
    options.institutionId === undefined
      ? await resolveScholarScopeInstitutionId(fastify, query.institution_slug)
      : options.institutionId

  const keyword = query.q?.trim()
  if (keyword) {
    const phonetic = pinyinQuery(keyword)
    const pinyinMatches: Prisma.scholarsWhereInput[] = []
    if (institutionId && phonetic) {
      pinyinMatches.push({
        directory_names: {
          some: {
            institutionId,
            OR: [{ spelling: { startsWith: phonetic } }, { initials: { startsWith: phonetic } }],
          },
        },
      })
    }
    and.push({
      OR: [
        { name: { contains: keyword, mode: 'insensitive' } },
        ...pinyinMatches,
        { bio: { contains: keyword, mode: 'insensitive' } },
        {
          subject_links: {
            some: {
              subject: {
                aliases: {
                  some: { alias: { contains: keyword, mode: 'insensitive' } },
                },
              },
            },
          },
        },
      ],
    })
  }
  if (institutionId) {
    and.push({ institution_people: { some: { institutionId } } })
  }
  if (options.omit !== 'college' && query.college) {
    and.push(
      institutionId
        ? { public_basics: { some: { institutionId, college: { has: query.college } } } }
        : { college: { has: query.college } },
    )
  }
  if (options.omit !== 'letter' && query.letter) {
    const letter = query.letter.toUpperCase()
    and.push(
      institutionId
        ? { directory_names: { some: { institutionId, letter } } }
        : { letter_index: letter },
    )
  }
  if (options.omit !== 'subject') {
    if (query.subject_id) {
      const subjectIds = await getAcademicSubjectDescendantIds(fastify.prisma, query.subject_id)
      if (subjectIds.length === 0) {
        and.push({ id: { equals: '00000000-0000-0000-0000-000000000000' } })
      } else {
        and.push({ subject_links: { some: { subjectId: { in: subjectIds } } } })
      }
    } else if (query.subject) {
      const normalizedAlias = normalizeAcademicSubjectName(query.subject)
      and.push({
        subject_links: {
          some: {
            subject: {
              aliases: { some: { normalizedAlias } },
            },
          },
        },
      })
    }
  }

  return and.length > 0 ? { AND: and } : {}
}
