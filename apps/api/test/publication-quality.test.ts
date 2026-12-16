import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lookupWorks, supplement, type Work } from '../src/bibliography/crossref'
import { normalizePaperMetadata } from '../src/bibliography/normalize'
import { qualityIssues, requirePublicationQuality } from '../src/bibliography/quality'

const base = {
  title: 'An example',
  publish_year: 2023,
  authors: [{ order: 1, name: 'Author A' }],
  authors_complete: true,
  identifiers: [{ scheme: 'pmid', value: '12345' }],
}
const work: Work = {
  DOI: '10.1234/demo',
  type: 'journal-article',
  title: ['An example.'],
  published: { 'date-parts': [[2023]] },
  'container-title': ['A Journal'],
  volume: '12',
  author: [{ given: 'A', family: 'B' }, { name: 'Working Group' }],
}

test('all venues are independent; no PDF or DOI required with another stable key', () => {
  for (const [kind, key] of [
    [0, 'journal_name'],
    [1, 'conference_name'],
    [2, 'journal_name'],
    [6, 'preprint_platform'],
  ] as const) {
    const article = { ...base, paper_type: kind }
    assert.deepEqual(
      qualityIssues(article, null).map((i) => i.field),
      [key],
    )
    const normalized = normalizePaperMetadata({ ...article, [key]: 'Venue' })
    assert.ok(normalized.item)
    requirePublicationQuality(normalized.item, null)
  }
  assert.throws(() =>
    requirePublicationQuality({ ...base, paper_type: 1, journal_name: 'Journal' }, null),
  )
  assert.throws(() =>
    requirePublicationQuality(
      { ...base, document_type: 'conference_paper', paper_type: 0, journal_name: 'Journal' },
      null,
    ),
  )
})

test('a known local author does not imply a complete list and patches use verified stored facts', () => {
  const paper = { ...base, paper_type: 0, journal_name: 'Test' }
  for (const patch of [
    { authors_complete: undefined },
    { authors: [] },
    { authors: [{ name: 'X et al.', order: 1 }] },
    { authors: [{ name: 'X', order: 2 }] },
    { publish_year: 9999 },
  ]) {
    assert.throws(() => requirePublicationQuality({ ...paper, ...patch }, null))
  }
  const stored = {
    ...paper,
    id: 'id',
    journal_id: null,
    author_links: [{ order: 1, order_verified: true, display_name: 'Example' }],
  }
  requirePublicationQuality({ title: paper.title, identifiers: [] }, stored)
  assert.throws(() =>
    requirePublicationQuality(
      { title: paper.title, identifiers: [] },
      { ...stored, authors_complete: false },
    ),
  )
  assert.throws(() =>
    requirePublicationQuality(
      { title: paper.title, identifiers: [] },
      { ...stored, author_links: [] },
    ),
  )
})

test('Crossref matches the DOI, version, title and original order and refuses disagreement', () => {
  const seed = { doi: work.DOI, title: 'An example' }
  const result = supplement(seed, work)
  assert.equal(result.journal_name, 'A Journal')
  assert.equal(result.publish_year, 2023)
  assert.deepEqual(
    result.authors?.map((a) => a.name),
    ['A B', 'Working Group'],
  )
  assert.equal(result.authors_complete, true)
  assert.equal(result.sources, undefined)
  for (const patch of [
    { doi: '10.1234/other' },
    { title: 'Different' },
    { publish_year: 2020 },
    { paper_type: 1 },
    { authors: base.authors },
  ]) {
    assert.throws(() => supplement({ ...seed, ...patch }, work))
  }
  assert.throws(() => supplement(seed, { ...work, type: 'posted-content' }))
  const conference = supplement(seed, {
    ...work,
    type: 'proceedings-article',
    event: { name: 'Conference' },
  })
  assert.equal(conference.conference_name, 'Conference')
  assert.equal(conference.journal_name, undefined)
})

test('DOI completion preserves only explicitly supplied catalogue sources', () => {
  const sources = [{ provider: 'catalogue', external_id: 'record-1', collected_on: '2025-04-01' }]
  const seed = { doi: work.DOI, title: 'An example', sources }
  const original = structuredClone(seed)
  const result = supplement(seed, work)
  assert.deepEqual(seed, original)
  assert.deepEqual(result.sources, original.sources)
  assert.deepEqual(supplement(result, work).sources, original.sources)
})

test('lookup never sends anything other than valid DOIs and discards unrelated responses', async () => {
  let calls = 0
  const result = await lookupWorks(
    [work.DOI, work.DOI, 'not a DOI', '10.9999/one,member:abc'],
    async (url, init) => {
      calls++
      const target = new URL(String(url))
      assert.equal(target.origin, 'https://api.crossref.org')
      assert.equal(target.searchParams.get('filter'), 'doi:' + work.DOI)
      assert.equal(init?.redirect, 'error')
      return Response.json({ message: { items: [work, { ...work, DOI: '10.1234/no' }] } })
    },
  )
  assert.equal(calls, 1)
  assert.deepEqual([...result.keys()], [work.DOI])
})
