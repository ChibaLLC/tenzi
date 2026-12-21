import { z } from 'zod'

const counts = z.object({
  people: z.number().int().min(0),
  tickets: z.number().int().min(0),
  comments: z.number().int().min(0),
  files: z.number().int().min(0),
})
const body = z.object({
  source: importSource,
  format: z.enum(IMPORT_FORMATS),
  step: z.enum(['started', 'finished']),
  counts,
})

/** Puts an import's start and end in the audit log: what the file had, and what was added. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { source, format, step, counts } = await readValidatedBody(event, body.parse)
  await auditImport(event, step === 'started' ? 'workspace.import_started' : 'workspace.import_finished', source, {
    format,
    ...counts,
  })
  return { ok: true }
})
