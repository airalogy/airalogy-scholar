import { spawnSync } from 'node:child_process'
import { auditFile, auditPath } from './source-privacy.mjs'

// Honour Git's temporary index during partial commits. Never print blob data on failure.
const git = (args, input) => {
  const result = spawnSync('git', args, { input, maxBuffer: 64 * 1024 * 1024 })
  if (result.status !== 0) throw new Error('Cannot inspect Git objects; privacy check stopped')
  return result.stdout
}

const raw = ['--raw', '--no-abbrev', '--no-renames', '--diff-filter=AMT', '-z']
const auditChanges = (args) => {
  const fields = git([...args, ...raw, '--']).toString().split('\0')
  const entries = new Map()
  for (let index = 0; index < fields.length;) {
    const header = fields[index++].trim()
    if (!header) continue
    const match = /^:\d{6} (100644|100755) [a-f0-9]+ ([a-f0-9]+) [AMT]$/u.exec(header)
    if (!match || !fields[index]) throw new Error('Expected a regular file in Git privacy check')
    const file = fields[index++]
    auditPath(file)
    entries.set(match[2] + ':' + file, { id: match[2], file })
  }

  const files = [...entries.values()]
  for (let i = 0; i < files.length; i += 64) {
    const batch = files.slice(i, i + 64)
    const data = git(['cat-file', '--batch'], batch.map(item => item.id + '\n').join(''))
    let offset = 0
    for (const { id, file } of batch) {
      const end = data.indexOf(10, offset)
      const [oid, kind, size] = data.toString('ascii', offset, end).split(' ')
      offset = end + 1
      if (end < 0 || id !== oid || kind !== 'blob' || !/^\d+$/u.test(size) || offset + Number(size) >= data.length) {
        throw new Error('Incomplete Git blob in privacy check')
      }
      auditFile(file, data.subarray(offset, offset + Number(size)))
      offset += Number(size) + 1
    }
  }
}

export const auditStaged = () => auditChanges(['diff', '--cached'])

// Called after pendingPush has verified all object IDs and their relationship to HEAD.
// Scan intermediate versions, not just the difference between the two tip trees.
export const auditOutgoing = (input) => {
  for (const line of input.trim().split('\n').filter(Boolean)) {
    const [, local, , remote] = line.trim().split(/\s+/u)
    if (/^0+$/u.test(local)) continue
    const range = /^0+$/u.test(remote) ? local : remote + '..' + local
    auditChanges(['log', '--format=', '--no-show-signature', '--root', '-m', range])
    auditFile('commit messages', git(['log', '--format=%B', '--no-show-signature', range, '--']))
    if (git(['cat-file', '-t', local]).toString().trim() === 'tag') {
      auditFile('tag message', git(['cat-file', 'tag', local]))
    }
  }
}
