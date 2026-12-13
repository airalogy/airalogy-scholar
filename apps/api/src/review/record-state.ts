import { Type, type Static } from 'typebox'
import { Check } from 'typebox/value'

export const RecordReviewSchema = Type.Union([
  Type.Literal('draft'),
  Type.Literal('not_submitted'),
  Type.Literal('pending_review'),
  Type.Literal('changes_requested'),
  Type.Literal('approved'),
  Type.Literal('archived'),
])

// A single source of truth for private record displays. Only the publication
// pointer (never the proposed audience of a revision) describes a live thesis.
export const RecordStateSchema = Type.Object({
  source: Type.Union([Type.Literal('integration'), Type.Literal('submission')]),
  collection: Type.Union([Type.Literal('uncollected'), Type.Literal('collected')]),
  review: RecordReviewSchema,
  publication: Type.Union([
    Type.Literal('unpublished'),
    Type.Literal('scheduled'),
    Type.Literal('published'),
    Type.Literal('previous_version'),
  ]),
})

export type RecordState = Static<typeof RecordStateSchema>

const reviewStatus = (status: string): RecordState['review'] => {
  if (Check(RecordReviewSchema, status)) return status
  throw new Error('Invalid review status')
}

interface RecordFacts {
  imported: boolean
  collectedAt: Date | null
  status: string
  published?: boolean
  previousVersion?: boolean
  confidential?: boolean
}

export const recordState = (facts: RecordFacts): RecordState => ({
  source: facts.imported ? 'integration' : 'submission',
  collection: facts.collectedAt || facts.published ? 'collected' : 'uncollected',
  review: reviewStatus(facts.status),
  publication: !facts.published
    ? 'unpublished'
    : facts.confidential
      ? 'scheduled'
      : facts.previousVersion
        ? 'previous_version'
        : 'published',
})

// Queues include returned records and approved internal-only records. Being
// visible here does not grant any action on the record.
export const importedThesisStatuses = ['not_submitted', 'changes_requested', 'approved']
