export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return importComments(await readValidatedBody(event, importCommentsBody.parse))
})
