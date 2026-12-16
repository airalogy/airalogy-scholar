import { Prisma, type PrismaClient } from '../../prisma/generated/client'
import { namePinyin } from '../utils/scholar-pinyin'

// Keyset batches bound memory and avoid touching identity fields or modification dates.
// Rechecking the name and NULL marker also makes concurrent upgrades and renames safe.
export const backfillDirectoryPinyin = async (db: PrismaClient): Promise<number> => {
  let total = 0
  for (const table of [Prisma.sql`scholars`, Prisma.sql`institution_people`]) {
    let cursor = Prisma.empty
    for (;;) {
      const rows: Array<{ id: string; name: string }> = await db.$queryRaw`
        SELECT id, name FROM ${table} WHERE name_pinyin IS NULL ${cursor}
        ORDER BY id LIMIT 500`
      if (rows.length === 0) break
      const batch = rows.map(({ id, name }) => ({ id, name, reading: namePinyin(name) }))
      total += await db.$executeRaw`
        UPDATE ${table} t SET name_pinyin=b.reading
        FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS b(id uuid, name text, reading text)
        WHERE t.id=b.id AND t.name=b.name AND t.name_pinyin IS NULL`
      cursor = Prisma.sql`AND id > ${rows.at(-1)!.id}::uuid`
    }
    // A newly populated database may still have no row estimates, leading to
    // nested scans of the affiliation view for every result until autovacuum.
    if (cursor !== Prisma.empty) await db.$executeRaw`ANALYZE ${table}`
  }
  return total
}
