/** Deletes an article and every article in it. */
export default defineEventHandler(async (event) => {
  const user = await requireStaff(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  await loadArticle(id)
  const deleted = await deleteArticle(id)
  announceArticle(event, user, id, null)
  articleChangedElsewhere(event, ...deleted)
  return { deleted: deleted.length }
})
