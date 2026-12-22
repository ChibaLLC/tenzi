import { db } from 'hub:db'

/** Which of an import's files are here already, so going on with it doesn't send them again. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return { keys: await knownFiles(db, await readValidatedBody(event, importKnownFilesBody.parse)) }
})
