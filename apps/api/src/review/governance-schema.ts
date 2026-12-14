import { Type, type Static } from 'typebox'

export const ReviewerRoleSchema = Type.Union([
  Type.Literal('library_intake'),
  Type.Literal('department'),
  Type.Literal('library_final'),
  Type.Literal('supervisor'),
  Type.Literal('responsible'),
])
const uuid = Type.String({ format: 'uuid' })
export const NamedReviewerSchema = Type.Object(
  {
    kind: Type.Literal('designated'),
    role: Type.Union([
      Type.Literal('department'),
      Type.Literal('library_intake'),
      Type.Literal('library_final'),
    ]),
    personId: uuid,
    nodeId: Type.Optional(uuid),
    // Compiled by the server. A submitted ID never creates or selects a grant.
    grantId: Type.Optional(uuid),
  },
  { additionalProperties: false },
)
export type NamedReviewer = Static<typeof NamedReviewerSchema>
export const ReviewGroupSchema = Type.Union([
  NamedReviewerSchema,
  Type.Object(
    {
      kind: Type.Literal('role'),
      role: ReviewerRoleSchema,
      nodeId: Type.Optional(Type.String({ format: 'uuid' })),
    },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal('authors') }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('departments') }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('supervisors') }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('responsible') }, { additionalProperties: false }),
])
export const GovernedStepSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 100 }),
    groups: Type.Array(ReviewGroupSchema, { minItems: 1, maxItems: 20 }),
    deadlineHours: Type.Integer({ minimum: 1, maximum: 8760 }),
    ccPersonIds: Type.Optional(
      Type.Array(Type.String({ format: 'uuid' }), { maxItems: 100, uniqueItems: true }),
    ),
  },
  { additionalProperties: false },
)
export type GovernedStep = Static<typeof GovernedStepSchema>
export const GovernedWorkflowSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 100 }),
    steps: Type.Array(GovernedStepSchema, { minItems: 1, maxItems: 10 }),
  },
  { additionalProperties: false },
)
export const ReviewerGrantSchema = Type.Object(
  {
    personId: Type.String({ format: 'uuid' }),
    role: Type.Union([ReviewerRoleSchema, Type.Literal('unit_submitter')]),
    nodeId: Type.Optional(Type.String({ format: 'uuid' })),
    startsAt: Type.String({ format: 'date-time' }),
    endsAt: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
    notes: Type.String({ minLength: 1, maxLength: 2000 }),
  },
  { additionalProperties: false },
)
export const TaskDecisionSchema = Type.Object(
  {
    versionId: Type.String({ format: 'uuid' }),
    decision: Type.Union([Type.Literal('approve'), Type.Literal('request_changes')]),
    notes: Type.Optional(Type.String({ maxLength: 2000 })),
  },
  { additionalProperties: false },
)
