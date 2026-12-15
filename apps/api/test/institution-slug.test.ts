import assert from 'node:assert/strict'
import test from 'node:test'
import { isInstitutionSlug, parseLegacyInstitutionSlugs } from '../src/utils/institution-slug'

test('current slugs use a single canonical ASCII spelling', () => {
  for (const slug of ['university', 'demo-1', 'a'.repeat(200)]) assert.ok(isInstitutionSlug(slug))
  for (const slug of ['', '示例大学', 'Demo', 'a_b', 'a--b', '-demo', 'demo-', 'a'.repeat(201)]) {
    assert.equal(isInstitutionSlug(slug), false)
  }
})

test('previous page slugs are optional, exact, unique and exclude the current slug', () => {
  assert.deepEqual(parseLegacyInstitutionSlugs(undefined, 'demo'), [])
  assert.deepEqual(parseLegacyInstitutionSlugs('示例大学, old-u,示例大学,demo', 'demo'), [
    '示例大学',
    'old-u',
  ])
  for (const value of ['a,,b', '../demo', 'a%2Fb', 'a?x', 'a#x', 'a\\b', 'x,'.repeat(20) + 'x']) {
    assert.throws(() => parseLegacyInstitutionSlugs(value, 'demo'), /INSTITUTION_SLUG_ALIASES/)
  }
})
