import assert from 'node:assert/strict'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { test } from 'vitest'
import { monitorDayTotals } from '../server/utils/monitor-history.ts'

test('a week of uptime survives missing rollups without counting checks twice or filling gaps', async () => {
  const client = createClient({ url: ':memory:' })
  try {
    const db = drizzle(client)
    const day = 86_400_000
    const today = Date.UTC(2026, 11, 13)
    const start = today - 6 * day
    await client.executeMultiple(`
      CREATE TABLE monitor_daily(monitor_id INTEGER, bucket INTEGER, checks INTEGER, failures INTEGER);
      CREATE TABLE monitor_hourly(monitor_id INTEGER, bucket INTEGER, checks INTEGER, failures INTEGER);
      CREATE TABLE monitor_checks(monitor_id INTEGER, at INTEGER, ok INTEGER);
      INSERT INTO monitor_daily VALUES (1, ${start}, 40, 2);
      INSERT INTO monitor_hourly VALUES (1, ${start}, 4, 1), (2, ${today}, 98, 0);
      INSERT INTO monitor_checks VALUES (1, ${start + 1}, 0), (1, ${today + 5}, 1), (1, ${today - 1}, 0);
    `)
    for (let i = 1; i <= 4; i++) {
      const bucket = start + i * day
      await client.execute({ sql: 'INSERT INTO monitor_hourly VALUES (1, ?, 10, 1)', args: [bucket] })
      await client.execute({ sql: 'INSERT INTO monitor_checks VALUES (1, ?, 0)', args: [bucket + 1000] })
    }
    const rows = await db.all<{ bucket: number; checks: number; failures: number }>(
      monitorDayTotals([1], start - day, today + 100),
    )
    assert.deepEqual(
      rows.sort((a, b) => a.bucket - b.bucket).map((r) => [r.bucket, r.checks, r.failures]),
      [[start, 40, 2], ...[1, 2, 3, 4].map((i) => [start + i * day, 10, 1]), [today - day, 1, 1], [today, 1, 0]],
    )
  } finally {
    client.close()
  }
})
