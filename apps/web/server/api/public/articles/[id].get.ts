export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const article = await publicArticle(id)
  if (!article) throw createError({ status: 404, message: 'Article not found' })
  return article
})
