export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event)
  return importPeople(admin, await readValidatedBody(event, importPeopleBody.parse))
})
