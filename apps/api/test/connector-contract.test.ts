import test from 'node:test'
import assert from 'node:assert/strict'
import { Check } from 'typebox/value'
import { reportSchema } from '../src/integrations/connectors/schema'
test('connector contract accepts bounded metadata, not import claims, credentials or raw diagnostics', () => {
  const item = { key: 'alpha', name: 'Example', kind: 'other', result: 'readable' }
  const base = {
    schemaVersion: 1,
    adapterVersion: '1.2.0',
    checkedAt: '2026-01-02T03:04:05.000Z',
    items: [item],
  }
  assert.ok(Check(reportSchema, base))
  const extended = {
    ...base,
    schemaVersion: 2,
    policy: { checkEveryMinutes: 60, conflictRule: 'hold_for_review' },
    items: [{ ...item, sourceTotal: 0 }],
  }
  assert.ok(Check(reportSchema, extended))
  for (const invalid of [
    { ...extended, policy: { script: 'do not run' } },
    { ...extended, policy: { checkEveryMinutes: 0 } },
    { ...extended, items: [{ ...item, sourceTotal: -1 }] },
    { ...extended, items: [{ ...item, sourceTotal: 1.5 }] },
    { ...base, items: extended.items },
  ])
    assert.equal(Check(reportSchema, invalid), false)
  for (const bad of [
    { ...base, schemaVersion: 2 },
    { ...base, imported: 10 },
    { ...base, token: 'hidden' },
    { ...base, items: [] },
    { ...base, items: Array(33).fill(item) },
    { ...base, items: [{ ...item, raw: 'upstream' }] },
    { ...base, items: [{ ...item, result: 'published' }] },
  ])
    assert.equal(Check(reportSchema, bad), false)
})
