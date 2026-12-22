import type { H3Event } from 'h3'
import { blob } from 'hub:blob'
import { ulid } from 'ulid'
import { z } from 'zod'

/**
 * Messages Cloudflare Email Routing handed to Tenzi that couldn't be received at that moment (plugins/inbound-email.ts).
 * Email Routing can't be asked to deliver again later, so Tenzi keeps them in blob storage and tries again every hour
 * (routes/_jobs/due-reminders.post.ts), for up to a week.
 */
const log = useLogger('email-tickets')
const FOLDER = 'inbound-email'
const KEEP_MS = 7 * 86_400_000
/** Per hourly run, so a backlog can't keep the job running for long. */
const PER_RUN = 20

const envelope = z.object({ to: z.string().max(500).nullable(), from: z.string().max(500).nullable() })

/** Keeps a message to try again later. Rejects when storage fails too. */
export async function holdInboundEmail(message: InboundMessage) {
  const id = ulid()
  // The envelope first: a message is only tried once its file exists, and then always has its envelope.
  const meta = JSON.stringify({ to: message.to ?? null, from: message.from ?? null })
  await putBlob(`${FOLDER}/${id}.json`, meta, { contentType: 'application/json' })
  await putBlob(`${FOLDER}/${id}.eml`, message.raw, { contentType: 'message/rfc822' })
  log.warn('message kept to try again later', { id })
}

/** Tries the messages kept by `holdInboundEmail` again. Never throws. */
export async function retryHeldEmail(event: H3Event) {
  const m = managedConfig()
  const prefix = managedBlobKey(m.managed ? m.workspaceId : null, `${FOLDER}/`)
  const { blobs } = await blob.list({ prefix, limit: 1000 })
  const messages = blobs.filter((b) => b.pathname.endsWith('.eml')).slice(0, PER_RUN)
  for (const file of messages) {
    const base = file.pathname.slice(0, -'.eml'.length)
    const done = () => blob.del([file.pathname, `${base}.json`]).catch(() => {})
    try {
      const [raw, meta] = await Promise.all([blob.get(file.pathname), blob.get(`${base}.json`)])
      if (!raw) {
        await done()
        continue
      }
      const json = meta
        ? await meta
            .text()
            .then((text) => JSON.parse(text) as unknown)
            .catch(() => null)
        : null
      const parsed = envelope.safeParse(json)
      const result = await receiveEmail(
        event,
        { raw: new Uint8Array(await raw.arrayBuffer()), ...(parsed.success ? parsed.data : {}) },
        { limitAll: false },
      )
      log.info('kept message received', { outcome: result.outcome, ticketId: result.ticketId })
      await done()
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode
      const age = Date.now() - new Date(file.uploadedAt).getTime()
      if (isTemporaryFailure(status) && age < KEEP_MS) continue
      log.error('kept message given up', {
        pathname: file.pathname,
        status,
        error: error instanceof Error ? error.message : String(error),
      })
      await done()
    }
  }
}
