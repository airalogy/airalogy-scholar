import { ZipReader, Uint8ArrayReader, type FileEntry } from '@zip.js/zip.js'

const MB = 1024 * 1024
const headers = [
  'DOI',
  '论文标题 / Title',
  '年份 / Year',
  '本院作者编号 / Unit author IDs',
  '类型 / Type',
  '语言 / Language',
  'PDF 文件名 / Filename',
]
const types = ['期刊论文', '会议论文', '综述', '学位论文', '专利', '技术报告']
const languages = ['中文', 'English', 'Deutsch', 'Français', '日本語', '其他']
export interface IntakeRow {
  row: number
  doi: string
  title: string
  publishYear: number
  identifiers: string[]
  paperType: number
  language: number
  pdfName: string
}
export interface IntakePackage {
  rows: IntakeRow[]
  pdfs: Map<string, File>
}
function fail(msg: string): never {
  throw new Error(msg)
}
const xml = (bytes: Uint8Array): Document => {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail('Unsupported workbook XML')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) fail('Invalid workbook XML')
  return doc
}
const nodes = (el: Element | Document, tag: string): Element[] =>
  Array.from(el.getElementsByTagNameNS('*', tag))
const read = async (entry: FileEntry, limit: number): Promise<Uint8Array<ArrayBuffer>> => {
  if (entry.uncompressedSize > limit) fail('File exceeds size limit: ' + entry.filename)
  const out = new Uint8Array(entry.uncompressedSize)
  let pos = 0
  await entry.getData(
    new WritableStream<Uint8Array>({
      write(chunk) {
        if (chunk.byteLength > out.length - pos) fail('File size mismatch')
        out.set(chunk, pos)
        pos += chunk.byteLength
      },
    }),
    { checkSignature: true, useWebWorkers: false },
  )
  if (pos !== out.length) fail('Incomplete file')
  return out
}
const entries = async (
  reader: ZipReader<unknown>,
  maxBytes: number,
  maxCount: number,
): Promise<Map<string, FileEntry>> => {
  const files = new Map<string, FileEntry>()
  let total = 0,
    count = 0
  for await (const e of reader.getEntriesGenerator()) {
    if (
      ++count > maxCount ||
      e.encrypted ||
      e.filename.includes('\\') ||
      e.filename.startsWith('/') ||
      e.filename.split('/').includes('..')
    )
      fail('Unsupported archive entry')
    if (e.directory) continue
    total += e.uncompressedSize
    if (!Number.isSafeInteger(total) || total > maxBytes || files.has(e.filename))
      fail('Oversized archive or duplicate filename')
    files.set(e.filename, e)
  }
  return files
}
const workbookRows = async (bytes: Uint8Array<ArrayBuffer>): Promise<IntakeRow[]> => {
  const reader = new ZipReader(new Uint8ArrayReader(bytes))
  try {
    const files = await entries(reader, 10 * MB, 100)
    const part = (key: string): Promise<Uint8Array<ArrayBuffer>> =>
      read(files.get(key) ?? fail('Missing workbook part: ' + key), 4 * MB)
    if ([...files.keys()].some((k) => /vbaProject|externalLinks/i.test(k)))
      fail('Use a plain XLSX workbook')
    const sheets = nodes(xml(await part('xl/workbook.xml')), 'sheet')
    if (sheets.length !== 1 || sheets[0]?.getAttribute('name') !== 'Papers')
      fail('Expected one Papers sheet')
    const sheetId = sheets[0].getAttributeNS(
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
      'id',
    )
    const rel = nodes(xml(await part('xl/_rels/workbook.xml.rels')), 'Relationship').find(
      (e) => e.getAttribute('Id') === sheetId,
    )
    const target = rel?.getAttribute('Target')?.replace(/^\/?xl\//, '')
    if (!target || !/^worksheets\/sheet\d+\.xml$/.test(target) || rel?.hasAttribute('TargetMode'))
      fail('Invalid worksheet reference')
    const strings = files.has('xl/sharedStrings.xml')
      ? nodes(xml(await part('xl/sharedStrings.xml')), 'si').map((e) =>
          nodes(e, 't')
            .map((t) => t.textContent)
            .join(''),
        )
      : []
    const doc = xml(await part('xl/' + target))
    const result: IntakeRow[] = [],
      seen = new Set<string>()
    let header = false,
      previous = 0
    for (const row of nodes(doc, 'row')) {
      const n = Number(row.getAttribute('r'))
      if (!Number.isSafeInteger(n) || n <= previous) fail('Invalid row order')
      previous = n
      if (n < 7) continue
      const cells = new Map<string, string>()
      for (const c of nodes(row, 'c')) {
        const address = /^([A-Z]+)(\d+)$/.exec(c.getAttribute('r') ?? '')
        if (!address || Number(address[2]) !== n || nodes(c, 'f').length)
          fail('Row ' + n + ': invalid cell or formula')
        const type = c.getAttribute('t') ?? 'n',
          raw = nodes(c, 'v')[0]?.textContent ?? ''
        const value =
          type === 's'
            ? /^\d+$/.test(raw)
              ? strings[Number(raw)]
              : undefined
            : type === 'inlineStr'
              ? nodes(c, 't')
                  .map((t) => t.textContent)
                  .join('')
              : type === 'n' || type === 'str'
                ? raw
                : undefined
        if (value === undefined) fail('Invalid cell: ' + address[0])
        if (!value.trim()) continue
        const col = address[1]!
        if (!/^[B-H]$/.test(col) || cells.has(col) || (n > 7 && col === 'E' && type === 'n'))
          fail('Invalid or non-text identifier cell: ' + address[0])
        cells.set(col, value.trim())
      }
      const v = (col: string): string => cells.get(col) ?? ''
      if (n === 7) {
        header = headers.every((h, i) => v('BCDEFGH'[i]!) === h)
        continue
      }
      if (!cells.size) continue
      const doi = v('B')
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
        .toLowerCase()
      const identifiers = v('E')
        .split(/[;；]/)
        .map((x) => x.trim())
      const paperType = types.indexOf(v('F')),
        language = languages.indexOf(v('G'))
      if (
        !header ||
        !/^10\.\d{4,9}\/\S+$/.test(doi) ||
        !v('C') ||
        !/^\d{4}$/.test(v('D')) ||
        identifiers.some((x) => !x) ||
        paperType < 0 ||
        language < 0 ||
        seen.has(doi)
      )
        fail('Row ' + n + ': check DOI, title, year, IDs, type, language or duplicate DOI')
      seen.add(doi)
      result.push({
        row: n,
        doi,
        title: v('C'),
        publishYear: Number(v('D')),
        identifiers,
        paperType,
        language,
        pdfName: v('H'),
      })
      if (result.length > 100) fail('Maximum 100 papers per batch')
    }
    if (!header || !result.length) fail('Fill the Papers template from row 8')
    return result
  } finally {
    await reader.close()
  }
}
export const readIntakePackage = async (file: File): Promise<IntakePackage> => {
  const bundle = /\.zip$/i.test(file.name)
  if ((!bundle && !/\.xlsx$/i.test(file.name)) || file.size > (bundle ? 100 : 4) * MB)
    fail('Use a supported XLSX or ZIP file within the size limit')
  const bytes = new Uint8Array(await file.arrayBuffer()),
    pdfs = new Map<string, File>()
  if (!bundle) {
    const rows = await workbookRows(bytes)
    if (rows.some((r) => r.pdfName)) fail('Include the referenced PDFs in a ZIP package')
    return { rows, pdfs }
  }
  const reader = new ZipReader(new Uint8ArrayReader(bytes))
  try {
    const parts = await entries(reader, 100 * MB, 104)
    const book = parts.get('papers.xlsx') ?? fail('Missing papers.xlsx')
    const rows = await workbookRows(await read(book, 4 * MB))
    parts.delete('papers.xlsx')
    for (const r of rows.filter((row) => row.pdfName)) {
      if (
        !/^[^/\\:]+\.pdf$/i.test(r.pdfName) ||
        Array.from(r.pdfName).some((c) => c.charCodeAt(0) < 32) ||
        pdfs.has(r.pdfName)
      )
        fail('Row ' + r.row + ': invalid or repeated PDF filename')
      const path = 'pdf/' + r.pdfName,
        entry = parts.get(path) ?? fail('Row ' + r.row + ': missing ' + path)
      const data = await read(entry, 25 * MB)
      if (new TextDecoder().decode(data.subarray(0, 5)) !== '%PDF-')
        fail('Row ' + r.row + ': not a PDF')
      pdfs.set(r.pdfName, new File([data], r.pdfName, { type: 'application/pdf' }))
      parts.delete(path)
    }
    if (parts.size) fail('Unreferenced file in the ZIP package')
    return { rows, pdfs }
  } finally {
    await reader.close()
  }
}
