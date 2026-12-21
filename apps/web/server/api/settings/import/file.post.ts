export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { files, form } = await readMultipart(event)
  const fields = Object.fromEntries(
    [...form.entries()].filter(([, value]) => typeof value === 'string' && value !== ''),
  )
  const input = parseFormFields(importFileFields, fields)
  if (files.length !== 1) throw createError({ status: 400, message: 'Send one file' })
  return importFile(files[0]!, input)
})
