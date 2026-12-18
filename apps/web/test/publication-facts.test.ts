// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { PaperResponse } from '@/api/papers'
import PublicationFacts from '@/components/PublicationFacts.vue'
import { citationText, bibliographyTex, canCite } from '@/utils/publication'
import i18n from '@/i18n'

const sample = {
  id: 'demo', authors_complete: true, title: 'Research & Development', paper_type: 0,
  journal_name: 'Journal', publish_year: 2023, volume: '42', issue: '12',
  article_number: 'e0001', doi: '10.1234/example',
  authors: Array.from({ length: 14 }, (_, i) => ({
    id: String(i), order: i + 1, order_verified: true, name: 'Name ' + (i + 1),
    email: null, scholar_id: i === 7 ? 'verified' : undefined
  }))
} as PaperResponse

it('keeps a verified middle author in sequence and expands the whole byline', async () => {
  const root = document.createElement('div')
  const app = createApp({ render: () => h(PublicationFacts, { paper: sample, scholarId: 'verified' }) })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:all(.*)*', component: {} }] })
  app.use(i18n).use(router).mount(root)
  try {
    const names = root.querySelector('.publication-authors')!
    expect(names.textContent).toContain('Name 3, …, Name 8, …, Name 14')
    expect(names.querySelectorAll('a')).toHaveLength(1)
    expect(names.querySelector('a')?.getAttribute('href')).toBe('/scholars/verified')
    expect(names.querySelector('a.current')?.getAttribute('aria-label')).toContain('Name 8')
    names.querySelector('button')!.click()
    await nextTick()
    expect(names.textContent).toContain(sample.authors.map(a => a.name).join(', '))
    expect(names.querySelectorAll('.current')).toHaveLength(1)
    expect(names.querySelector('.current')?.textContent).toBe('Name 8')
    expect(root.textContent).toContain('42(12): e0001')
  } finally { app.unmount() }
})

it('exports all names and never exports an incomplete or unverified byline', () => {
  expect(bibliographyTex(sample)).toContain('Research \\& Development')
  expect(bibliographyTex(sample)).toContain('{Name 13} and {Name 14}')
  expect(citationText(sample)).toContain('Journal, 2023, 42(12): e0001')
  expect(canCite({ ...sample, paper_type: 1 })).toBe(false)
  expect(canCite({ ...sample, authors_complete: false })).toBe(false)
  const unverified = { ...sample, authors: [{ ...sample.authors[0], order_verified: false }] }
  expect(bibliographyTex(unverified)).toBe('')
  expect(citationText(unverified)).toBe('')
})
