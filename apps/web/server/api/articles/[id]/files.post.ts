/** Stores files for an article; the editor puts them in the text. */
export default defineEventHandler(async (event) => {
  const user = await requireStaff(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  await loadArticle(id)
  const { files } = await readMultipart(event)
  if (!files.length) throw createError({ status: 400, message: 'Choose a file' })
  const rows = await storeAttachments(`articles/${id}`, files, { articleId: id }, user.id)
  return rows.map(toAttachmentDTO)
})
