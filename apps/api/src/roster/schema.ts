import { Type, type Static } from 'typebox'
import { PersonnelRoleSchema } from '../directory/schema'

export const uuid = Type.String({ format: 'uuid' })
const word = Type.String({ minLength: 1, maxLength: 64, pattern: '\\S' })
export const PolicySchema = Type.Object(
  {
    keepProfiles: Type.Boolean(),
    audience: Type.Union([Type.Literal('site'), Type.Literal('authenticated')]),
    groups: Type.Array(
      Type.Object(
        {
          key: Type.String({ pattern: '^[a-z0-9_-]{1,50}$' }),
          zh: word,
          en: word,
          codes: Type.Array(Type.Union([PersonnelRoleSchema, Type.Literal('unknown')]), {
            minItems: 1,
            maxItems: 12,
            uniqueItems: true,
          }),
          mode: Type.Union([Type.Literal('manual'), Type.Literal('works'), Type.Literal('all')]),
        },
        { additionalProperties: false },
      ),
      { maxItems: 24 },
    ),
  },
  { additionalProperties: false },
)
export type Policy = Static<typeof PolicySchema>
export const defaultPolicy: Policy = { keepProfiles: true, audience: 'site', groups: [] }
export const Filter = Type.Object(
  {
    q: Type.Optional(Type.String({ maxLength: 100 })),
    unit: Type.Optional(Type.String({ maxLength: 200 })),
    unassigned: Type.Optional(Type.Boolean()),
    code: Type.Optional(word),
    hasWorks: Type.Optional(Type.Boolean()),
    queued: Type.Optional(Type.Boolean()),
    listed: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
)
export type Filters = Static<typeof Filter>
export const Change = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('policy'),
      policy: PolicySchema,
      expectedRevision: Type.Integer({ minimum: 0 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('selection'),
      mode: Type.Union([
        Type.Literal('include'),
        Type.Literal('exclude'),
        Type.Literal('auto'),
        Type.Literal('queue'),
        Type.Literal('unqueue'),
      ]),
      target: Type.Union([
        Type.Object(
          { ids: Type.Array(uuid, { minItems: 1, maxItems: 100, uniqueItems: true }) },
          { additionalProperties: false },
        ),
        Type.Object({ filter: Filter }, { additionalProperties: false }),
      ]),
    },
    { additionalProperties: false },
  ),
])
export type ChangeInput = Static<typeof Change>
export const RosterRow = Type.Object({
  id: uuid,
  name: Type.String(),
  units: Type.Array(Type.String()),
  codes: Type.Array(Type.String()),
  lifecycle: Type.String(),
  active: Type.Boolean(),
  works: Type.Integer(),
  listed: Type.Boolean(),
  linked: Type.Boolean(),
  queued: Type.Boolean(),
  exception: Type.Union([Type.String(), Type.Null()]),
})
export const Impact = Type.Object({
  matched: Type.Integer(),
  added: Type.Integer(),
  removed: Type.Integer(),
  unchanged: Type.Integer(),
  revision: Type.Integer(),
  token: Type.String(),
})
export const result = <T extends import('typebox').TSchema>(schema: T) =>
  Type.Object({ code: Type.Literal(0), data: schema })
