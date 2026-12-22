import { db } from 'hub:db'

/**
 * Stores one imported file. Whether it's here already is asked first, before the plan's storage is checked, so going on
 * with an import never fails on a file it has.
 */
export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event)
  const form = await readFormData(event)
  const fields = Object.fromEntries(
    [...form.entries()].filter(([, value]) => typeof value === 'string' && value !== ''),
  )
  const input = parseFormFields(importFileFields, fields)
  const files = form.getAll('files').filter((v): v is File => typeof v !== 'string' && v.size > 0)
  if (files.length !== 1) throw createError({ status: 400, message: 'Send one file' })
  const file = files[0]!
  const target = await importedFileOwner(db, input)
  if ('known' in target) return { created: false, missing: false }
  if ('missing' in target) return { created: false, missing: true }
  ensureBlob(file, { maxSize: UPLOAD_LIMITS.maxSize })
  try {
    await storeAttachments(target.folder, [file], target.owner, await importedUploader(db, input.uploader), {
      importKey: target.importKey,
      ...(input.createdAt && { createdAt: new Date(input.createdAt) }),
    })
  } catch (error) {
    // Another browser stored it at the same moment; storeAttachments removed our copy.
    if (await isKnownFile(db, target.importKey)) return { created: false, missing: false }
    throw error
  }
  await auditImportOnce(event, db, admin, input.source)
  return { created: true, missing: false }
})
