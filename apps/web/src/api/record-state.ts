export interface RecordState {
  source: 'submission' | 'integration'
  collection: 'collected' | 'uncollected'
  review: 'draft' | 'not_submitted' | 'pending_review' | 'changes_requested' | 'approved' | 'archived'
  publication: 'unpublished' | 'scheduled' | 'published' | 'previous_version'
}
