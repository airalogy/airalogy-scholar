import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { auditFile, auditPath } from './source-privacy.mjs'

const root = path.resolve(import.meta.dirname, '..')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim()
const sample = 'test-only-' + 'x'.repeat(35)

test('local deployment material is excluded and still rejected when force-added', async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'scholar-ignore-'))
  try {
    git(fixture, 'init', '--quiet')
    await writeFile(path.join(fixture, '.gitignore'), await readFile(path.join(root, '.gitignore')))
    const docker = (await readFile(path.join(root, '.dockerignore'), 'utf8')).split('\n')
    for (const rule of ['**/.env.*', '**/*.env', '**/.private/', '**/*.pem', '**/*.key', '**/*.p12', '**/*.dump', '**/*.bak']) {
      assert.ok(docker.includes(rule), rule)
    }
    assert.ok(docker.indexOf('!**/.env.example') > docker.indexOf('**/*.env.*'))
    for (const file of [
      '.env.production', 'apps/api/.env.bak', 'deploy/settings.env', '.private/config',
      '.local-data/export.csv', 'deploy/server.key', 'tls/server.key.old', 'deploy/db/backup.sql', 'tls/server.pem', 'signing.p12',
      '.ssh/id_rsa', 'deployment.dump', 'deploy/backups/archive', 'deploy/branding/mark.png',
      'deploy/release.manifest.json', 'backup.sql.gz', 'secrets.bak',
    ]) {
      assert.equal(git(fixture, 'check-ignore', '--no-index', '--', file), file)
      assert.throws(() => auditPath(file), /Private deployment/)
    }
    for (const file of ['deploy/.env.example', 'apps/api/.env.example', 'deploy/branding/.gitkeep']) {
      await mkdir(path.dirname(path.join(fixture, file)), { recursive: true })
      await writeFile(path.join(fixture, file), '')
      assert.equal(git(fixture, 'ls-files', '--others', '--exclude-standard', '--', file), file)
      assert.doesNotThrow(() => auditPath(file))
    }
  } finally {
    await rm(fixture, { recursive: true, force: true })
  }
})

test('credentials cannot hide in templates, renamed files or binary-prefixed content', () => {
  for (const value of ['REVIEW_SMTP_KEY=' + 'a'.repeat(64), 'JWT_SECRET=' + sample, 'ghp_' + 'x'.repeat(40), '-----BEGIN ' + 'ENCRYPTED PRIVATE KEY-----']) {
    for (const encoding of ['utf8', 'utf16le']) {
      assert.throws(() => auditFile('deploy/.env.example', Buffer.from('\0' + value, encoding)),
        error => /credential/i.test(error.message) && !error.message.includes(value))
    }
  }
  assert.doesNotThrow(() => auditFile('deploy/.env.example', Buffer.from('JWT_SECRET=\nAPP_VERSION=1\n')))
})

test('audit reads the index and each outgoing revision even when HEAD is clean', async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'scholar-index-'))
  try {
    const run = (...args) => git(fixture, ...args)
    const commit = (name) => {
      run('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', name)
      return run('rev-parse', 'HEAD')
    }
    const module = new URL('./check-git-privacy.mjs', import.meta.url).href
    const check = (call) => execFileSync(process.execPath, ['--input-type=module', '-e',
      'import { auditStaged, auditOutgoing } from ' + JSON.stringify(module) + '; ' + call,
    ], { cwd: fixture, env: { ...env, RELEASE_SOURCE_FORBIDDEN_MARKERS: sample }, stdio: 'pipe' })
    const blocked = (call) => assert.throws(() => check(call), error =>
      /Private deployment/.test(String(error.stderr)) && !String(error.stderr).includes(sample))
    const file = path.join(fixture, 'note')
    run('init', '--quiet')
    await writeFile(file, 'clean')
    run('add', 'note')
    check('auditStaged()')
    const base = commit('fixture')
    await writeFile(file, sample)
    run('add', 'note')
    await writeFile(file, 'clean')
    blocked('auditStaged()')
    commit('fixture containing simulated marker')
    run('add', 'note')
    check('auditStaged()')
    const head = commit('restore clean tip')
    blocked('auditOutgoing("ref ' + head + ' ref ' + base + '")')
    check('auditOutgoing("ref ' + head + ' ref ' + head + '")')
    await writeFile(path.join(fixture, '.env.production'), '')
    run('add', '-f', '.env.production')
    blocked('auditStaged()')
  } finally {
    await rm(fixture, { recursive: true, force: true })
  }
})
