import { Type } from 'typebox'
import { Policy, uuid, result } from './contract'
const optionalText = Type.Optional(Type.String()),
  text = Type.String(),
  flag = Type.Boolean(),
  nullable = Type.Union([text, Type.Null()])
const labels = Type.Array(Type.Object({ label: text, state: text }))
const listing = Type.Object(
  { id: uuid, title: text, doi: nullable, status: text },
  { additionalProperties: false },
)
const privateRow = Type.Object({
  ...listing.properties,
  correction: nullable,
  unitVerified: flag,
  canResolve: flag,
  correctionCaseStatus: nullable,
  changeCaseId: nullable,
  canReopen: flag,
  revision: Type.Integer(),
  name: text,
  byline: text,
  hidden: flag,
  fresh: flag,
  policyRevision: Type.Integer(),
  source: text,
  siteEligible: flag,
  cleared: flag,
  site: flag,
  waiting: nullable,
  personal: text,
  lab: labels,
  unit: labels,
  campus: flag,
  publicRecord: flag,
  restricted: flag,
  history: Type.Array(
    Type.Object({
      action: text,
      at: text,
      stage: optionalText,
      actor: optionalText,
      notes: optionalText,
    }),
  ),
})
export const settingsResponse = {
  200: result(Type.Object({ revision: Type.Integer(), policy: Policy })),
}
export const itemsResponse = {
  200: result(
    Type.Object({
      enabled: flag,
      items: Type.Array(Type.Union([privateRow, listing])),
      next: Type.Union([Type.Integer(), Type.Null()]),
    }),
  ),
}
export const materialsResponse = {
  200: result(
    Type.Array(
      Type.Object({
        claimId: uuid,
        title: text,
        doi: nullable,
        authors: Type.Array(Type.Object({ id: uuid, name: text })),
      }),
    ),
  ),
}
