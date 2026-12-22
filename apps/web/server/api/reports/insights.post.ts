import { z } from 'zod'

const body = z.object({ days: z.number().int().min(1).max(REPORT_MAX_DAYS), timeZone: reportTimeZone })

/** What stands out in the report, in a few lines. Only when someone asks. */
export default defineEventHandler(async (event) => {
  const user = await requireInternal(event)
  const { days, timeZone } = await readValidatedBody(event, body.parse)
  return reportInsights(event, user, days, timeZone)
})
