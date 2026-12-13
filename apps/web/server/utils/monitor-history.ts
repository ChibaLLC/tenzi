import { sql } from 'drizzle-orm'

const hour = 3_600_000
const day = 24 * hour

/** Use one source per interval: completed days, then uncovered hours, then checks not yet rolled up. */
export function monitorDayTotals(ids: number[], from: number, now: number) {
  const today = Math.floor(now / day) * day
  const hourStart = Math.floor(now / hour) * hour
  return sql`
    WITH selected AS (SELECT value FROM json_each(${JSON.stringify(ids)})),
    history AS (
      SELECT monitor_id, bucket, checks, failures FROM monitor_daily
      WHERE monitor_id IN selected AND bucket >= ${from} AND bucket < ${today}
      UNION ALL
      SELECT h.monitor_id, h.bucket - h.bucket % ${day}, h.checks, h.failures FROM monitor_hourly h
      WHERE h.monitor_id IN selected AND h.bucket >= ${from} AND h.bucket < ${hourStart}
        AND (h.bucket >= ${today} OR NOT EXISTS (
          SELECT 1 FROM monitor_daily d WHERE d.monitor_id = h.monitor_id AND d.bucket = h.bucket - h.bucket % ${day}
        ))
      UNION ALL
      SELECT c.monitor_id, c.at - c.at % ${day}, 1, CASE WHEN c.ok THEN 0 ELSE 1 END FROM monitor_checks c
      WHERE c.monitor_id IN selected AND c.at >= ${from} AND c.at <= ${now}
        AND (c.at >= ${today} OR NOT EXISTS (
          SELECT 1 FROM monitor_daily d WHERE d.monitor_id = c.monitor_id AND d.bucket = c.at - c.at % ${day}
        ))
        AND (c.at >= ${hourStart} OR NOT EXISTS (
          SELECT 1 FROM monitor_hourly h WHERE h.monitor_id = c.monitor_id AND h.bucket = c.at - c.at % ${hour}
        ))
    )
    SELECT monitor_id AS id, bucket, sum(checks) AS checks, sum(failures) AS failures
    FROM history GROUP BY monitor_id, bucket`
}
