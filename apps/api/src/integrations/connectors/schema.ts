import { Type, type Static } from 'typebox'

import { snapshotSchema, coverageSchema, revisionSchema } from './coverage'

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
const richerItem = Type.Object(
  {
    ...item.properties,
    sourceTotal: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  },
  options,
)
const policy = Type.Object(
  {
    managedHealthChecks: Type.Optional(Type.Literal(true)),
    nextCheckAt: Type.Optional(date),
    checkEveryMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 525600 })),
    identityRule: Type.Optional(
      Type.Union([Type.Literal('verified_identifier'), Type.Literal('source_scoped')]),
    ),
    conflictRule: Type.Optional(Type.Literal('hold_for_review')),
    absenceRule: Type.Optional(Type.Literal('retain_on_incremental')),
  },
  options,
)
const preparationIssue = Type.Object(
  {
    at: date,
    reason: Type.Union([
      Type.Literal('source'),
      Type.Literal('identity'),
      Type.Literal('size'),
      Type.Literal('mapping'),
    ]),
  },
  options,
)
const originalReport = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    adapterVersion: Type.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$' }),
    checkedAt: date,
    items: Type.Array(item, { minItems: 1, maxItems: 32 }),
  },
  options,
)
export const reportSchema = Type.Union([
  originalReport,
  Type.Object(
    {
      ...originalReport.properties,
      schemaVersion: Type.Literal(2),
      preparationIssue: Type.Optional(preparationIssue),
      sourceRevisions: Type.Optional(Type.Array(revisionSchema, { maxItems: 2 })),
      snapshots: Type.Optional(Type.Array(snapshotSchema, { maxItems: 2 })),
      policy,
      items: Type.Array(richerItem, { minItems: 1, maxItems: 32 }),
    },
    options,
  ),
])
export type ConnectorReport = Static<typeof reportSchema>
const interval = Type.Integer({ minimum: 5, maximum: 10080 })
export const controlRequest = Type.Union([
  Type.Object({ action: Type.Literal('enable') }, options),
  Type.Object({ action: Type.Literal('disable') }, options),
  Type.Object({ action: Type.Literal('check') }, options),
  Type.Object(
    { action: Type.Literal('schedule'), intervalMinutes: interval, nextCheckAt: date },
    options,
  ),
])
export const controlState = Type.Object({
  canManage: Type.Boolean(),
  enabled: Type.Boolean(),
  intervalMinutes: interval,
  nextCheckAt: nullable,
  requestedAt: nullable,
  dispatchedAt: nullable,
})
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
        items: Type.Array(richerItem),
        preparationIssue: Type.Optional(preparationIssue),
        sourceRevisions: Type.Optional(Type.Array(revisionSchema, { maxItems: 2 })),
        coverage: Type.Array(coverageSchema),
        policy: Type.Optional(policy),
        control: Type.Optional(controlState),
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
