import type { PaperAuthor, PaperResponse } from '@/api/papers'

export const publicationVenue = (paper: Partial<Pick<PaperResponse, 'paper_type' | 'conference_name' | 'preprint_platform' | 'journal_name'>>): string =>
  (paper.paper_type === 1 ? paper.conference_name : paper.paper_type === 6
    ? paper.preprint_platform : paper.journal_name)?.trim() || ''

export const publicationLocator = (p: Partial<Pick<PaperResponse, 'volume' | 'issue' | 'pages' | 'article_number'>>): string => [
  [p.volume, p.issue ? '(' + p.issue + ')' : ''].filter(Boolean).join(''),
  p.pages || p.article_number
].filter(Boolean).join(': ')

export const canCite = (p: PaperResponse): boolean =>
  !!(p.title.trim() && p.publish_year && publicationVenue(p) && p.authors_complete && p.authors.length &&
    [0, 1, 2, 6].includes(p.paper_type ?? -1) &&
    p.authors.every((a, i) => a.order_verified && a.order === i + 1 && a.name.trim()))

export const visibleByline = (authors: PaperAuthor[], current?: string): PaperAuthor[] =>
  authors.length <= 6 ? authors : authors.filter((a, i) =>
    i < 3 || i === authors.length - 1 || (current && a.scholar_id === current))

// Preserve the supplied name order, including collective authors. Never guess a surname.
export const citationText = (p: PaperResponse): string => {
  if (!canCite(p)) return ''
  const conference = p.paper_type === 1
  const category = conference ? '[C]//' : p.paper_type === 6 ? '[EB/OL]. ' : '[J]. '
  const authors = p.authors.slice(0, 3).map(a => a.name).join(', ') +
    (p.authors.length > 3 ? (/[\u4e00-\u9fff]/u.test(p.authors[0].name) ? ', 等' : ', et al') : '')
  const source = [publicationVenue(p), p.publish_year, publicationLocator(p)].filter(Boolean).join(', ')
  return authors + '. ' + p.title + category + source + '.' + (p.doi ? ' DOI: ' + p.doi + '.' : '')
}

const escapeTex = (s: string): string => s.replace(/[\r\n\t]/gu, ' ').replace(/[\\{}%$&#_^~]/gu, c =>
  ({ '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}' } as Record<string, string>)[c] ?? '\\' + c)

export const bibliographyTex = (p: PaperResponse): string => {
  if (!canCite(p)) return ''
  const kind = p.paper_type === 1 ? 'inproceedings' : p.paper_type === 6 ? 'misc' : 'article'
  const venue = kind === 'article' ? 'journal' : kind === 'misc' ? 'howpublished' : 'booktitle'
  const fields = { title: p.title, [venue]: publicationVenue(p), year: String(p.publish_year),
    volume: p.volume, number: p.issue, pages: p.pages, eid: p.article_number, doi: p.doi }
  const lines = Object.entries(fields).flatMap(([key, value]) => value ? ['  ' + key + ' = {' + escapeTex(value) + '}'] : [])
  lines.unshift('  author = {' + p.authors.map(a => '{' + escapeTex(a.name) + '}').join(' and ') + '}')
  return '@' + kind + '{scholar' + p.id.replace(/\W/gu, '') + ',\n' + lines.join(',\n') + '\n}\n'
}
