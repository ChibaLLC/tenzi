import { z } from 'zod'
import { db } from 'hub:db'

/** Settings → Import data: how much of an import is here already. Admins only, like everything in this folder. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { source } = await getValidatedQuery(event, z.object({ source: importSource }).parse)
  return importedCounts(db, source)
})
