import { Type, type Static } from 'typebox'

const options = { additionalProperties: false } as const

const date = Type.String({ format: 'date-time' })
const nullable = Type.Union([date, Type.Null()])
const item = Type.Object(
  {
    key: Type.String({ pattern: '^[a-z][a-z0-9_-]{0,63}$' }),
    name: Type.String({ minLength: 1, maxLength: 100, pattern: '^[^<>\\u0000-\\u001f]+$' }),
    kind: Type.Union([Type.Literal('directory'), Type.Literal('theses'), Type.Literal('other')]),
    result: Type.Union([
      Type.Literal('readable'),
      Type.Literal('auth_failed'),
      Type.Literal('unavailable'),
      Type.Literal('invalid_data'),
      Type.Literal('unchecked'),
    ]),
  },
  options,
)
export const reportSchema = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    adapterVersion: Type.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$' }),
    checkedAt: date,
    items: Type.Array(item, { minItems: 1, maxItems: 32 }),
  },
  options,
)
export type ConnectorReport = Static<typeof reportSchema>
const run = Type.Object({
  id: Type.String(),
  at: date,
  status: Type.String(),
  rows: Type.Integer(),
})
export const listSchema = Type.Object({
  code: Type.Literal(0),
  data: Type.Object({
    items: Type.Array(
      Type.Object({
        id: Type.String(),
        name: Type.String(),
        credentialStatus: Type.Union([
          Type.Literal('active'),
          Type.Literal('expired'),
          Type.Literal('revoked'),
        ]),
        expectedHours: Type.Integer(),
        checkedAt: nullable,
        staleAt: nullable,
        adapterVersion: Type.Union([Type.String(), Type.Null()]),
        items: Type.Array(item),
        directory: Type.Union([
          Type.Null(),
          Type.Object({
            latest: Type.Union([run, Type.Null()]),
            preview: Type.Union([run, Type.Null()]),
            applied: Type.Union([run, Type.Null()]),
          }),
        ]),
        theses: Type.Union([
          Type.Null(),
          Type.Object({ lastDraftAt: nullable, draftsCreated: Type.Integer() }),
        ]),
      }),
    ),
  }),
})
export const ack = Type.Object({ code: Type.Literal(0) })
