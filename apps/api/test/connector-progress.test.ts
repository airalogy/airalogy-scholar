import test from 'node:test'
import assert from 'node:assert/strict'
import { Check } from 'typebox/value'
import { snapshotSchema, reconcile, type Snapshot } from '../src/integrations/connectors/coverage'
const s: Snapshot = {
  kind: 'theses',
  batchKey: 'a'.repeat(64),
  observedAt: '2026-01-01T00:00:00.000Z',
  total: 10,
  held: 0,
  omitted: 0,
}
test('no binding, inconsistent receipts and unknown denominators cannot imply completion', () => {
  assert.equal(reconcile(s, null).state, 'unknown')
  assert.equal(reconcile(s, { verified: 11, pending: 0 }).verified, null)
  assert.equal(Check(snapshotSchema, { ...s, total: undefined }), false)
  assert.equal(Check(snapshotSchema, { ...s, verified: 10 }), false)
  assert.equal(Check(snapshotSchema, { ...s, records: [{ name: 'demo' }] }), false)
})
test('reconciles only the closed population of one snapshot and distinguishes zero from missing', () => {
  for (const [state, snapshot, evidence] of [
    ['empty', { ...s, total: 0 }, { verified: 0, pending: 0 }],
    ['complete', s, { verified: 10, pending: 0 }],
    ['partial', { ...s, held: 2, omitted: 1 }, { verified: 3, pending: 0 }],
    ['awaiting', s, { verified: 0, pending: 10 }],
    ['awaiting', { ...s, held: 2 }, { verified: 0, pending: 0 }],
    ['not_started', s, { verified: 0, pending: 0 }],
    ['staging', s, { verified: 0, pending: 0, status: 'staging' }],
    ['failed', s, { verified: 0, pending: 0, status: 'failed' }],
  ] as const)
    assert.equal(reconcile(snapshot, evidence).state, state)
})
