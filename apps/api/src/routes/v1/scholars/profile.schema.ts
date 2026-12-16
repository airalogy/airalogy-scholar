import { publicAffiliation, roleSchema } from '../../../utils/scholar-affiliations'
import { Type, type Static } from '@fastify/type-provider-typebox'

const strict = { additionalProperties: false }
const uuid = Type.String({ format: 'uuid' })
const unitInput = Type.Object(
  {
    id: Type.Union([uuid, Type.String({ pattern: '^keep:[0-9]+$' })]),
    role: roleSchema,
  },
  strict,
)
const direction = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 200, pattern: '\\S' }),
    description: Type.String({ maxLength: 4000 }),
  },
  strict,
)
export const profileFields = ['title', 'units', 'research', 'bio', 'pinyin'] as const
export const profileParams = Type.Object({ id: uuid }, strict)
export const profileBody = Type.Object(
  {
    version: Type.String({ pattern: '^[a-f0-9]{64}$' }),
    changes: Type.Object(
      {
        title: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])),
        pinyin: Type.Optional(
          Type.Union([Type.String({ minLength: 1, maxLength: 800 }), Type.Null()]),
        ),
        units: Type.Optional(
          Type.Union([
            Type.Array(uuid, { maxItems: 50, uniqueItems: true }),
            Type.Array(unitInput, { maxItems: 50 }),
            Type.Null(),
          ]),
        ),
        research: Type.Optional(Type.Union([Type.Array(direction, { maxItems: 50 }), Type.Null()])),
        bio: Type.Optional(Type.Union([Type.String({ maxLength: 20000 }), Type.Null()])),
      },
      { ...strict, minProperties: 1 },
    ),
  },
  strict,
)
export type ProfileBody = Static<typeof profileBody>
const strings = Type.Array(Type.String())
export const profileResponse = Type.Object({
  code: Type.Literal(0),
  data: Type.Object({
    version: Type.String(),
    pinyin: Type.String(),
    letter: Type.String(),
    title: Type.String(),
    bio: Type.String(),
    research: Type.Array(Type.Object({ name: Type.String(), description: Type.String() })),
    unitNames: strings,
    displayUnits: Type.Array(
      Type.Object({ id: Type.String(), name: Type.String(), role: roleSchema }),
    ),
    importedUnits: Type.Array(
      Type.Object({ ...publicAffiliation.properties, sourceUrl: Type.Optional(Type.String()) }),
    ),
    unitIds: strings,
    manual: strings,
    officialUnits: strings,
    options: Type.Array(Type.Object({ id: uuid, label: Type.String() })),
  }),
})
export type ProfileData = Static<typeof profileResponse>['data']
