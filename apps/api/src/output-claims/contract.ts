import { Type, type Static } from 'typebox'
import { PersonnelRoleSchema } from '../directory/schema'
export const uuid = Type.String({ format: 'uuid' })
export const note = Type.String({ minLength: 1, maxLength: 500, pattern: '\\S' })
export const Stage = Type.Object(
  {
    label: Type.String({ minLength: 1, maxLength: 80, pattern: '\\S' }),
    space: Type.Union([Type.Literal('lab'), Type.Literal('unit')]),
    nodeId: Type.Union([uuid, Type.Literal('publication')]),
    codes: Type.Array(PersonnelRoleSchema, { uniqueItems: true, maxItems: 12 }),
    waive: Type.Boolean(),
  },
  { additionalProperties: false },
)
export const Policy = Type.Object(
  {
    delegates: Type.Optional(
      Type.Array(
        Type.Object(
          {
            personId: uuid,
            nodeId: uuid,
            verify: Type.Boolean(),
            personName: Type.Optional(Type.String({ maxLength: 250 })),
            nodeName: Type.Optional(Type.String({ maxLength: 250 })),
            appointmentId: Type.Optional(uuid),
          },
          { additionalProperties: false },
        ),
        { maxItems: 150 },
      ),
    ),
    enabled: Type.Boolean(),
    site: Type.Optional(Type.Boolean()),
    campus: Type.Boolean(),
    stages: Type.Array(Stage, { maxItems: 8 }),
  },
  { additionalProperties: false },
)
export type OutputPolicy = Static<typeof Policy>
export type OutputStage = Static<typeof Stage>
export const defaults: OutputPolicy = { enabled: false, campus: false, stages: [] }
export const Offer = Type.Object(
  { claimId: uuid, authorId: uuid, personId: uuid, notes: note },
  { additionalProperties: false },
)
export const ExternalOffer = Type.Object(
  {
    doi: Type.String({ minLength: 1, maxLength: 200 }),
    bylineKey: Type.String({ minLength: 1, maxLength: 200 }),
    personIdentifier: Type.String({ minLength: 1, maxLength: 100 }),
    notes: note,
  },
  { additionalProperties: false },
)
export type ExternalNomination = Static<typeof ExternalOffer>
export type Nomination = Static<typeof Offer>
export const Decision = Type.Object(
  {
    action: Type.Union(
      [
        'correct',
        'removeCorrection',
        'keepCorrection',
        'accept',
        'decline',
        'approve',
        'dispute',
        'hide',
        'restore',
        'reopen',
        'clearSite',
        'blockSite',
        'redirect',
      ].map((s) => Type.Literal(s)),
    ),
    revision: Type.Integer({ minimum: 1 }),
    recipient: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    notes: Type.Optional(Type.String({ maxLength: 500 })),
  },
  { additionalProperties: false },
)
export type Action = Static<typeof Decision>
export const IdRevision = Type.Object({ id: uuid, revision: Type.Integer() })
export const result = <T extends import('typebox').TSchema>(data: T) =>
  Type.Object({ code: Type.Literal(0), data })
export interface Trail {
  action: string
  actor: string
  at: string
  notes: string
  stage?: string
}
export const entry = (action: string, actor: string, notes: string, stage?: string): Trail => ({
  action,
  actor,
  notes,
  at: new Date().toISOString(),
  ...(stage ? { stage } : {}),
})
