const secretPatterns = [
  /-----BEGIN (?:EC |OPENSSH |RSA |DSA |ENCRYPTED )?PRIVATE KEY-----/u,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /\bASIA[0-9A-Z]{16}\b/u,
  /\bAIza[0-9A-Za-z_-]{35}\b/u,
  /\bgh[pousr]_[0-9A-Za-z_]{30,}\b/u,
  /\bgithub_pat_[0-9A-Za-z_]{30,}\b/u,
  /\bglpat-[0-9A-Za-z_-]{20,}\b/u,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/u,
  /\bnpm_[0-9A-Za-z]{36}\b/u,
  /\bsk-[0-9A-Za-z_-]{32,}\b/u,
  /\b(?:rk|sk)_live_[0-9A-Za-z]{16,}\b/u,
  /\beyJ[0-9A-Za-z_-]+\.eyJ[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\b/u,
  /^\s*\/\/registry\.[^:]+\/:_authToken\s*=/mu,
  /\/Users\/[^/\s]+/u,
  /\bC:\\Users\\[^\\\s]+/iu,
]

const markers = (process.env.RELEASE_SOURCE_FORBIDDEN_MARKERS ?? '')
  .split(',').map(value => value.trim().toLowerCase()).filter(Boolean)

const checkMarkers = (text) => {
  if (!markers.length) return
  const normalized = text.toLowerCase()
  if (markers.some(marker => normalized.includes(marker))) {
    throw new Error('Private deployment marker detected; remove it before sharing')
  }
}

export const auditPath = (file) => {
  checkMarkers(file)
  const name = file.split('/').at(-1)
  if (
    /(^|\/)(\.local-data|\.private|\.ssh|data)(\/|$)/iu.test(file) ||
    /^deploy\/(backups|state|branding)\//iu.test(file) && file !== 'deploy/branding/.gitkeep' ||
    /^deploy\/[^/]+\.(tar(\.gz)?|images|platform|sha256|manifest\.json)$/iu.test(file) ||
    /^deploy\/.*\.sql$/iu.test(file) ||
    (name !== '.env.example' && /\.env($|\.)/iu.test(name)) ||
    /\.(key|pem)\.|(?:credentials|service-account.*)\.json$/iu.test(name) ||
    /^(?:\.envrc|\.netrc|\.pgpass|id_(?:rsa|ecdsa|ed25519))$/iu.test(name) ||
    /\.(?:pem|key|ovpn|p8|pfx|p12|jks|kdbx|db|sqlite3?|pgdump|dump|backup|bak|sql\.(?:gz|zst|xz|zip))$/iu.test(name)
  ) {
    throw new Error('Private deployment file blocked; keep runtime files outside the public repository')
  }
}

// Do not skip a whole file because it contains a NUL (e.g. UTF-16 or a binary prefix).
export const auditFile = (file, content) => {
  const text = content.toString('utf8').replaceAll('\0', '')
  checkMarkers(text)
  if (/^-- PostgreSQL database (?:cluster )?dump\b/mu.test(text) || secretPatterns.some(pattern => pattern.test(text))) {
    throw new Error('Credential-shaped value or local home path detected in ' + JSON.stringify(file))
  }
  const assignments = /^[ \t]*(?:export[ \t]+)?([A-Z0-9_]*(?:PASSWORD|_SECRET|_API_KEY|ACCESS_KEY_ID|_ACCESS_TOKEN)|REVIEW_SMTP_KEY|DATABASE_URL|API_KEY|SECRET|ACCESS_TOKEN)[ \t]*=([^\r\n]*)$/gmu
  for (const [, key, raw] of text.matchAll(assignments)) {
    const value = raw.trim().replace(/^['"]|['"]$/gu, '')
    if (!value || /^(?:replace-with-|\$|<)/u.test(value)) continue
    if (key === 'POSTGRES_PASSWORD' && value === 'postgres' && file === 'docker/database/.env.example') continue
    if (key === 'DATABASE_URL' && /^postgresql:\/\/(?:postgres:postgres@localhost|user:password@localhost|scholar:replace-with-a-long-random-database-password@postgres):/u.test(value)) continue
    throw new Error('Non-placeholder deployment credential detected in ' + JSON.stringify(file))
  }
}
