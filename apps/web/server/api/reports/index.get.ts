import { z } from 'zod'

export const query = z.object({
  days: z.coerce.number().int().min(1).max(REPORT_MAX_DAYS).default(30).describe('How many days, today included'),
  timeZone: reportTimeZone,
})

/** The Reports page. The whole team; people outside it get a 404. */
export default defineEventHandler(async (event) => {
  await requireInternal(event)
  const { days, timeZone } = await getValidatedQuery(event, query.parse)
  return (await loadReport(days, timeZone)).report
})
