import { Type, type Static } from '@fastify/type-provider-typebox'

const strict = { additionalProperties: false }
const uuid = Type.String({ format: 'uuid' })
const direction = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 200, pattern: '\\S' }),
    description: Type.String({ maxLength: 4000 }),
  },
  strict,
)
export const profileFields = ['title', 'units', 'research', 'bio'] as const
export const profileParams = Type.Object({ id: uuid }, strict)
export const profileBody = Type.Object(
  {
    version: Type.String({ pattern: '^[a-f0-9]{64}$' }),
    changes: Type.Object(
      {
        title: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])),
        units: Type.Optional(
          Type.Union([Type.Array(uuid, { maxItems: 50, uniqueItems: true }), Type.Null()]),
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
    title: Type.String(),
    bio: Type.String(),
    research: Type.Array(Type.Object({ name: Type.String(), description: Type.String() })),
    unitNames: strings,
    unitIds: strings,
    manual: strings,
    officialUnits: strings,
    options: Type.Array(Type.Object({ id: uuid, label: Type.String() })),
  }),
})
export type ProfileData = Static<typeof profileResponse>['data']
