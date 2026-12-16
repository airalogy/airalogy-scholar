import { normalizeDoi } from '../utils/doi'
import type { PaperMetadataInput } from './schema'
import { publicationKind } from './quality'
import { BibliographyConflict } from './identity'

interface DateParts {
  'date-parts'?: number[][]
}
interface Contributor {
  given?: string
  family?: string
  name?: string
  sequence?: string
}
export interface Work {
  DOI: string
  type: string
  title?: string[]
  author?: Contributor[]
  published?: DateParts
  'published-print'?: DateParts
  'published-online'?: DateParts
  'container-title'?: string[]
  volume?: string
  issue?: string
  page?: string
  'article-number'?: string
  event?: { name?: string }
  subtype?: string
  publisher?: string
}

const textKey = (s: string): string =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&amp;/gu, '&')
    .replace(/[‐‑‒–—]/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\.$/u, '')
const plain = (s?: string): string | undefined =>
  s?.trim() && !/[<>\p{Cc}]/u.test(s) ? s.trim() : undefined
const conflict = (field: string): never => {
  throw new BibliographyConflict(
    'quality_conflict',
    field,
    'Crossref mismatch: verify the published version',
  )
}

export const supplement = (input: PaperMetadataInput, work: Work): PaperMetadataInput => {
  const title = input.title ?? (input.titles?.find((t) => t.is_primary) ?? input.titles?.[0])?.title
  const doi = normalizeDoi(input.doi ?? '')
  if (!doi || doi !== normalizeDoi(work.DOI)) conflict('doi')
  if (!title || !work.title?.[0] || textKey(title) !== textKey(work.title[0])) conflict('title')
  const kind =
    work.type === 'journal-article'
      ? 0
      : work.type === 'proceedings-article'
        ? 1
        : work.type === 'posted-content' && work.subtype === 'preprint'
          ? 6
          : null
  if (kind === null) return conflict('paper_type')
  const prior = publicationKind(input)
  if (prior !== undefined && prior !== kind && !(prior === 2 && kind === 0)) conflict('paper_type')
  const year = (work['published-print'] ?? work.published ?? work['published-online'])?.[
    'date-parts'
  ]?.[0]?.[0]
  // Only the importing institution supplies sources. A DOI lookup is not an import.
  const item = { ...input, paper_type: prior ?? kind }
  const suppliedYear =
    input.publish_year ?? (input.publish_date ? Number(input.publish_date.slice(0, 4)) : undefined)
  if (suppliedYear && year && year !== suppliedYear) conflict('publish_year')
  if (year && !suppliedYear) item.publish_year = year
  const source = kind === 1 ? work.event?.name : work['container-title']?.[0]
  const field = kind === 0 ? 'journal_name' : kind === 1 ? 'conference_name' : 'preprint_platform'
  const supplied = input[field] ?? (kind === 0 ? input.journal?.name : undefined)
  if (source && supplied && textKey(source) !== textKey(supplied)) conflict(field)
  if (!supplied && plain(source)) item[field] = source!.trim()
  const extra = {
    volume: work.volume,
    issue: work.issue,
    pages: work.page,
    article_number: work['article-number'],
  }
  for (const key of Object.keys(extra) as Array<keyof typeof extra>) {
    const value = plain(extra[key])
    if (!value || value.length > (key === 'pages' ? 50 : 100)) continue
    if (item[key] && textKey(item[key]!) !== textKey(value)) conflict(key)
    item[key] ??= value
  }
  const byline = work.author?.map((a, i) => ({
    name: plain(a.name ?? [a.given, a.family].filter(Boolean).join(' ')) ?? '',
    order: i + 1,
    contributor_type: a.name ? ('group' as const) : ('person' as const),
  }))
  if (byline?.length && byline.every((a) => a.name && !/^et al\.?$/iu.test(a.name))) {
    if (input.authors?.length) {
      if (
        byline.length !== input.authors.length ||
        input.authors.some((a) => textKey(a.name) !== textKey(byline[a.order - 1]?.name ?? ''))
      )
        conflict('authors')
    } else if (input.authors_complete !== false) item.authors = byline
    item.authors_complete ??= true
  }
  return item
}

// Network access is explicit per preview. Send DOI values only; never follow a
// returned URL. Bind each response to the requested DOI, not to batch position.
export const lookupWorks = async (
  dois: string[],
  request: typeof fetch = fetch,
): Promise<Map<string, Work>> => {
  const index = new Map<string, Work>()
  const ids = [
    ...new Set(dois.map(normalizeDoi).filter((d) => /^10\.\d{4,9}\/[\w./();:+-]{1,180}$/u.test(d))),
  ]
  const deadline = Date.now() + 45000
  for (let i = 0; i < ids.length && Date.now() < deadline; i += 20) {
    const group = ids.slice(i, i + 20)
    const query = new URLSearchParams({
      filter: group.map((d) => 'doi:' + d).join(','),
      rows: String(group.length),
      select:
        'DOI,title,type,author,container-title,published,published-print,published-online,volume,issue,page,article-number,event',
    })
    try {
      const res = await request('https://api.crossref.org/works?' + query, {
        redirect: 'error',
        signal: AbortSignal.timeout(7000),
        headers: { Accept: 'application/json' },
      })
      if (!res.ok || !res.body) {
        await res.body?.cancel()
        break
      }
      const reader = res.body.getReader()
      let size = 0
      const buffers: Uint8Array[] = []
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        size += chunk.value.length
        if (size > 8000000) {
          await reader.cancel()
          return index
        }
        buffers.push(chunk.value)
      }
      const response = JSON.parse(Buffer.concat(buffers).toString('utf8')) as {
        message: { items: Work[] }
      }
      for (const work of response.message.items) {
        const doi = normalizeDoi(work.DOI)
        if (group.includes(doi)) index.set(doi, work)
      }
    } catch {
      break
    }
    if (i + 20 < ids.length) await new Promise<void>((resolve) => setTimeout(resolve, 1000))
  }
  return index
}
