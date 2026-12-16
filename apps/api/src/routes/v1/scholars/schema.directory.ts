import { roleSchema } from '../../../utils/scholar-affiliations'
import { Type, type Static } from '@fastify/type-provider-typebox'

const NullableString = Type.Union([Type.String(), Type.Null()])
export const Badge = Type.Object({ key: Type.String(), zh: Type.String(), en: Type.String() })
const UnitKind = Type.Union([
  Type.Literal('college'),
  Type.Literal('department'),
  Type.Literal('unit'),
])

export const ScholarDirectoryQuerySchema = Type.Object(
  {
    q: Type.Optional(Type.String({ maxLength: 200 })),
    group: Type.Optional(Type.String({ pattern: '^[a-z0-9_-]{1,50}$' })),
    unit: Type.Optional(Type.String({ maxLength: 512 })),
    subject_id: Type.Optional(Type.String({ format: 'uuid' })),
    letter: Type.Optional(Type.String({ pattern: '^[A-Za-z#]$' })),
    sort: Type.Optional(
      Type.Union([Type.Literal('relevance'), Type.Literal('name')], { default: 'relevance' }),
    ),
    institution_slug: Type.Optional(Type.String({ maxLength: 200 })),
    page: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000, default: 1 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 60, default: 24 })),
  },
  { additionalProperties: false },
)

export const ScholarDirectoryDataSchema = Type.Object({
  requiresLogin: Type.Optional(Type.Boolean()),
  items: Type.Array(
    Type.Object({
      id: Type.String({ format: 'uuid' }),
      name: Type.String(),
      avatar: NullableString,
      personProfile: Type.Optional(Type.Boolean()),
      labels: Type.Optional(Type.Array(Badge)),
      title: NullableString,
      units: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), role: roleSchema })),
      research: Type.Array(Type.String()),
      summary: Type.String(),
      letter: Type.String(),
    }),
  ),
  total: Type.Integer({ minimum: 0 }),
  page: Type.Integer({ minimum: 1 }),
  limit: Type.Integer({ minimum: 1 }),
  nameOrder: Type.Union([Type.Literal('pinyin'), Type.Literal('unicode')]),
  facets: Type.Object({
    groups: Type.Optional(Type.Array(Badge)),
    units: Type.Array(
      Type.Object({
        id: Type.String(),
        name: Type.String(),
        kind: UnitKind,
        parentId: NullableString,
        count: Type.Integer({ minimum: 0 }),
      }),
    ),
    subjects: Type.Array(
      Type.Object({
        id: Type.String(),
        code: Type.String(),
        parentId: NullableString,
        nameZh: Type.String(),
        nameEn: NullableString,
        count: Type.Integer({ minimum: 0 }),
      }),
    ),
    letters: Type.Array(
      Type.Object({ letter: Type.String(), count: Type.Integer({ minimum: 0 }) }),
    ),
  }),
})

export const ScholarDirectoryResponseSchema = Type.Object({
  code: Type.Literal(0),
  data: ScholarDirectoryDataSchema,
})

export type ScholarDirectoryQuery = Static<typeof ScholarDirectoryQuerySchema>
export type ScholarDirectoryData = Static<typeof ScholarDirectoryDataSchema>
