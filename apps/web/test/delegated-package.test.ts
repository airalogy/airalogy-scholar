// @vitest-environment jsdom
import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { readIntakePackage } from '@/utils/delegated-package'

const enc = new TextEncoder()
const file = (name: string, bytes: Uint8Array): File =>
  ({ name, size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer }) as File
const zip = async (entries: Map<string, Uint8Array>): Promise<Uint8Array> => {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 })
  for (const [name, bytes] of entries) await writer.add(name, new Uint8ArrayReader(bytes))
  return writer.close()
}
const workbook = async (pdf = '', idType = 'text'): Promise<Uint8Array> => {
  const template = await fs.readFile(path.join(process.cwd(), 'public/templates/unit-papers.xlsx'))
  const r = new ZipReader(new Uint8ArrayReader(template)),
    files = new Map<string, Uint8Array>()
  for (const entry of await r.getEntries()) {
    if (entry.directory) continue
    let bytes = await entry.getData(new Uint8ArrayWriter(), { useWebWorkers: false })
    if (entry.filename === 'xl/worksheets/sheet1.xml') {
      const doc = new DOMParser().parseFromString(
        new TextDecoder().decode(bytes),
        'application/xml',
      )
      const row = Array.from(doc.getElementsByTagNameNS('*', 'row')).find(
        (el) => el.getAttribute('r') === '8',
      )!
      const values = [
        '10.1234/fixture',
        'Synthetic example',
        '2026',
        '0003',
        '期刊论文',
        'English',
        pdf,
      ]
      for (const [i, value] of values.entries()) {
        const c = Array.from(row.children).find(
          (el) => el.getAttribute('r') === 'BCDEFGH'[i] + '8',
        )!
        c.replaceChildren()
        if (i === 3 && idType === 'number') {
          c.setAttribute('t', 'n')
          const v = doc.createElementNS(c.namespaceURI, 'v')
          v.textContent = '3'
          c.append(v)
        } else {
          c.setAttribute('t', 'inlineStr')
          const s = doc.createElementNS(c.namespaceURI, 'is'),
            t = doc.createElementNS(c.namespaceURI, 't')
          t.textContent = value
          s.append(t)
          c.append(s)
        }
      }
      bytes = enc.encode(new XMLSerializer().serializeToString(doc))
    }
    files.set(entry.filename, bytes)
  }
  await r.close()
  return zip(files)
}
it('reads a completed copy of the shipped Excel template; text IDs keep leading zeros', async () => {
  const batch = await readIntakePackage(file('fill.xlsx', await workbook()))
  expect(batch.rows[0]).toMatchObject({
    row: 8,
    doi: '10.1234/fixture',
    identifiers: ['0003'],
    paperType: 0,
    language: 1,
  })
  await expect(readIntakePackage(file('fill.xlsx', await workbook('', 'number')))).rejects.toThrow(
    'E8',
  )
})
it('associates exactly the named PDF inside a ZIP; missing and orphan attachments stop preview', async () => {
  const contents = new Map([['papers.xlsx', await workbook('demo.pdf')]])
  await expect(readIntakePackage(file('sample.zip', await zip(contents)))).rejects.toThrow(
    'missing',
  )
  contents.set('pdf/demo.pdf', enc.encode('%PDF-1.7 fixture'))
  const result = await readIntakePackage(file('sample.zip', await zip(contents)))
  expect(result.pdfs.get('demo.pdf')?.name).toBe('demo.pdf')
  contents.set('pdf/other.pdf', enc.encode('%PDF-1.7 fixture'))
  await expect(readIntakePackage(file('sample.zip', await zip(contents)))).rejects.toThrow(
    'Unreferenced',
  )
})
