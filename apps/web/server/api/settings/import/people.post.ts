import { db } from 'hub:db'

export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event)
  const input = await readValidatedBody(event, importPeopleBody.parse)
  const result = await importPeople(db, admin, input)
  if ('refused' in result) throw createError({ status: result.status, message: result.refused })
  await auditImportOnce(event, db, admin, input.source)
  return result
})
