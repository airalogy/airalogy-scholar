import { Type, type Static } from 'typebox'
import { Check } from 'typebox/value'
import type { Prisma } from '../../prisma/generated/client'

const positive = (maximum: number): ReturnType<typeof Type.Integer> =>
  Type.Integer({ minimum: 1, maximum })
export const Policy = Type.Object(
  {
    downloads10: positive(500),
    downloads24: positive(5000),
    requests1: positive(300),
    parallel: positive(20),
    unique10: positive(500),
    unique24: positive(5000),
    theses24: positive(5000),
    cooldown: positive(1440),
    alerts: Type.Boolean(),
    retention: Type.Union([Type.Literal(0), Type.Integer({ minimum: 7, maximum: 3650 })]),
  },
  { additionalProperties: false },
)
export type Settings = Static<typeof Policy>
export const defaults: Settings = {
  downloads10: 20,
  downloads24: 100,
  requests1: 30,
  parallel: 5,
  unique10: 30,
  unique24: 150,
  theses24: 60,
  cooldown: 10,
  alerts: true,
  retention: 0,
}
export const readPolicy = async (
  tx: Prisma.TransactionClient,
  institutionId: string,
): Promise<{ revision: number; settings: Settings }> => {
  const saved = await tx.resource_access_policies.findUnique({ where: { institutionId } })
  if (!saved) return { revision: 0, settings: defaults }
  if (!Check(Policy, saved.settings)) throw new Error('Invalid resource protection configuration')
  return { revision: saved.revision, settings: saved.settings }
}

export interface Usage {
  requests1: number
  parallel: number
  downloads10: number
  downloads24: number
  unique10: number
  unique24: number
  theses24: number
  seen10: boolean
  seen24: boolean
  cooling: Date | null
  strikes: number
}
export interface Decision {
  signal: string | null
  blocked: boolean
  until: Date | null
}

// Retries consume request capacity but never count the same document twice in a window.
export const decideAccess = (
  policy: Settings,
  usage: Usage,
  mode: 'preview' | 'download',
  thesis: boolean,
  override: { action: string; until: Date | null } | null,
  now: Date,
): Decision => {
  const active = override?.until && override.until > now ? override : null
  if (active?.action === 'hold') return { signal: 'hold', blocked: true, until: active.until }
  if (usage.cooling && usage.cooling > now)
    return { signal: 'cooling', blocked: true, until: usage.cooling }
  const multiplier = active?.action === 'boost' ? 2 : 1
  const checks: Array<
    [
      keyof Pick<
        Settings,
        | 'requests1'
        | 'parallel'
        | 'downloads10'
        | 'downloads24'
        | 'unique10'
        | 'unique24'
        | 'theses24'
      >,
      boolean,
    ]
  > = [
    ['parallel', true],
    ['requests1', true],
    ['downloads10', mode === 'download'],
    ['downloads24', mode === 'download'],
    ['unique10', !usage.seen10],
    ['unique24', !usage.seen24],
    ['theses24', thesis && !usage.seen24],
  ]
  let warning = false
  for (const [key, applies] of checks) {
    if (!applies) continue
    const limit = policy[key] * (key === 'parallel' || key === 'requests1' ? 1 : multiplier)
    if (usage[key] >= limit) {
      const temporary = key === 'parallel' || key === 'requests1'
      const minutes = temporary ? 0 : policy.cooldown
      return {
        signal: key,
        blocked: true,
        until: minutes ? new Date(now.getTime() + minutes * 60000) : null,
      }
    }
    if (!['parallel', 'requests1'].includes(key) && usage[key] + 1 >= Math.ceil(limit * 0.8))
      warning = true
  }
  return { blocked: false, until: null, signal: policy.alerts && warning ? 'warning' : null }
}
