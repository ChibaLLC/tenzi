/** A question about the numbers, in anyone's own words. The conversation comes with it: nothing is stored. */
export default defineEventHandler(async (event) => {
  const user = await requireInternal(event)
  return askReport(event, user, await readValidatedBody(event, askReportBody.parse))
})
