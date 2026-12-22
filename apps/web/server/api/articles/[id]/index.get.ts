export default defineEventHandler(async (event) => {
  await requireInternal(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return articleDTO(await loadArticle(id))
})
