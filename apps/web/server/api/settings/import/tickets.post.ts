export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return importTickets(await readValidatedBody(event, importTicketsBody.parse))
})
