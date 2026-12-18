import type { H3Event } from 'h3'
import { and, eq } from 'drizzle-orm'
import { deriveSecret } from 'nuxt/server'
import { ulid } from 'ulid'
import { z } from 'zod'
import { db, schema } from 'hub:db'
import {
  AGENT_PROMPT_ID_RE,
  AGENT_PROMPT_OPTION_ID_RE,
  agentPromptButtonData,
  type AgentPromptOption,
  type AgentPromptVia,
} from '../../../shared/utils/agent-notify'
import {
  parsePromptOptions,
  respondToAgentPromptCore,
  signAgentPromptLink,
  toAgentPromptResponse,
  verifyAgentPromptLink,
  type AgentPromptRow,
} from './core'

const log = useLogger('agent-prompts')

let promptLinkKeyPromise: Promise<Uint8Array> | undefined

function promptLinkKey() {
  promptLinkKeyPromise ??= deriveSecret('tenzi:agent-prompt-links').then(
    (hex) => new Uint8Array(hex.match(/../g)!.map((b) => parseInt(b, 16))),
  )
  promptLinkKeyPromise.catch(() => (promptLinkKeyPromise = undefined))
  return promptLinkKeyPromise
}

/** Builds a signed `/ap/<promptId>/<optionId>?e=<exp>&t=<sig>` URL for email / ntfy action buttons. */
export async function agentPromptActionUrl(event: H3Event, promptId: string, optionId: string, expiresAt: Date) {
  const exp = Math.floor(expiresAt.getTime() / 1000)
  const t = await signAgentPromptLink(await promptLinkKey(), { promptId, optionId, exp })
  return publicUrl(event, `/ap/${promptId}/${optionId}?${new URLSearchParams({ e: String(exp), t })}`)
}

/** Records a user's choice on an interactive prompt, broadcasts realtime, queues webhooks, and writes an audit entry. */
export async function respondToAgentPrompt(
  event: H3Event,
  input: { promptId: string; optionId: string; actorUserId: string; via: AgentPromptVia },
) {
  return respondToAgentPromptCore(
    {
      db,
      onResponded: async (row, selectedOption) => {
        const respondedAt = (row.respondedAt ?? new Date()).toISOString()
        const payload: AgentPromptRespondedEvent = {
          promptId: row.id,
          selectedOptionId: selectedOption.id,
          label: selectedOption.label,
          respondedByUserId: input.actorUserId,
          respondedVia: input.via,
          respondedAt,
        }

        // Notify the creating agent AND all open browser tabs of the recipient immediately.
        const targets = [channels.user(row.createdByUserId)]
        if (row.targetUserId !== row.createdByUserId) targets.push(channels.user(row.targetUserId))
        publish(event, targets, { type: 'agent_prompt.responded', body: payload })

        // Queue signed outbound webhook event for stateless agents.
        const actor = (event.context.eventActor as EventActor | undefined) ?? {
          type: 'user' as const,
          id: input.actorUserId,
          name: null,
        }
        const [evtRow] = await db
          .insert(schema.events)
          .values({
            id: `evt_${ulid().toLowerCase()}`,
            type: 'agent_prompt.responded',
            occurredAt: new Date(respondedAt),
            actorType: actor.type,
            actorId: actor.id,
            actorName: actor.name,
            subjectType: 'agent_prompt',
            subjectId: row.id,
            data: {
              ...payload,
              createdByUserId: row.createdByUserId,
              targetUserId: row.targetUserId,
            },
            changes: null,
          })
          .returning()
        if (evtRow) {
          await queueWebhookDeliveries(event, evtRow).catch((err) =>
            log.error('webhook queue failed', err instanceof Error ? err.message : String(err)),
          )
        }

        await audit(
          event,
          'agent.prompt_responded',
          { type: 'agent_prompt', id: row.id, name: row.title ?? row.message.slice(0, 80) },
          {
            selectedOptionId: selectedOption.id,
            label: selectedOption.label,
            via: input.via,
          },
        )
      },
    },
    input,
  )
}

/** Builds Telegram inline keyboard rows (up to 2 buttons per row) for an interactive prompt. */
export function buildPromptTelegramButtons(
  promptId: string,
  options: AgentPromptOption[],
  openUrl?: string,
): TelegramButton[][] {
  const rows: TelegramButton[][] = []
  for (let i = 0; i < options.length; i += 2) {
    rows.push(
      options.slice(i, i + 2).map((o) => ({
        text: o.label,
        data: agentPromptButtonData(promptId, o.id),
      })),
    )
  }
  if (openUrl && telegramLinkButtonOk(openUrl)) {
    rows.push([{ text: 'Open in Tenzi', url: openUrl }])
  }
  return rows
}

/**
 * For normal-urgency notifications with interactive options, also delivers inline buttons to the recipient's connected
 * & enabled Telegram channel (respecting quiet hours). Returns true if sent.
 */
export async function deliverNormalPromptToTelegram(
  event: H3Event,
  prompt: AgentPromptRow,
  targetRole: 'admin' | 'member' | 'viewer' | 'external',
  link?: string,
): Promise<boolean> {
  const bot = await telegramConfig()
  if (!bot) return false
  const channel = await db.query.userChannels.findFirst({
    where: and(
      eq(schema.userChannels.userId, prompt.targetUserId),
      eq(schema.userChannels.provider, 'telegram'),
      eq(schema.userChannels.state, 'connected'),
      eq(schema.userChannels.enabled, true),
    ),
  })
  if (!channel?.externalChatId) return false

  // Respect quiet hours for normal-urgency prompts.
  if (targetRole !== 'external') {
    const { prefs } = await readPrefs(prompt.targetUserId, targetRole)
    const quiet = quietDecision(prefs, 'urgent', Date.now())
    if (!quiet.send) return false
  }

  const options = parsePromptOptions(prompt.optionsJson)
  const appName = brandName(await readBranding(), event)
  const openUrl = link ? publicUrl(event, link) : publicUrl(event, '/')
  const text = [prompt.title ? `${appName}: ${prompt.title}` : appName, prompt.message].join('\n\n')
  const buttons = buildPromptTelegramButtons(prompt.id, options, openUrl)
  try {
    await sendTelegramMessage(channel.externalChatId, text, buttons)
    return true
  } catch (error) {
    if (error instanceof TelegramError && error.gone && channel.externalUserId) {
      await markTelegramGone(event, channel.externalUserId, error.message).catch(() => {})
    } else {
      log.warn('telegram prompt delivery failed', error instanceof Error ? error.message : String(error))
    }
    return false
  }
}

/** Attaches prompt metadata to a list of NotificationDTOs in a single batched query. */
export async function attachPromptsToNotifications(dtos: NotificationDTO[]): Promise<NotificationDTO[]> {
  if (!dtos.length) return dtos
  const ids = dtos.map((d) => d.id)
  const rows = await db.select().from(schema.agentPrompts).where(inList(schema.agentPrompts.notificationId, ids))
  if (!rows.length) return dtos
  const byNotificationId = new Map<number, AgentPromptRow>()
  for (const row of rows) {
    if (row.notificationId !== null) byNotificationId.set(row.notificationId, row)
  }
  const now = Date.now()
  return dtos.map((dto) => {
    const promptRow = byNotificationId.get(dto.id)
    return promptRow ? { ...dto, prompt: toAgentPromptResponse(promptRow, now) } : dto
  })
}

const promptLinkParams = z.object({
  id: z.string().regex(AGENT_PROMPT_ID_RE),
  option: z.string().regex(AGENT_PROMPT_OPTION_ID_RE),
})
const promptLinkQuery = z.object({
  e: z.coerce.number().int().positive(),
  t: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
})

/**
 * Signed action link handler for `/ap/<promptId>/<optionId>?e=<exp>&t=<sig>`.
 * `GET` renders a lightweight no-script confirmation form so email link scanners cannot auto-select an option;
 * `POST` verifies Origin and records the choice idempotently.
 */
export async function handleAgentPromptLink(event: H3Event, method: 'GET' | 'POST') {
  const wantsJson = (getHeader(event, 'accept') ?? '').includes('application/json')
  const appName = brandName(await readBranding(), event)

  const answer = (
    status: number,
    title: string,
    text: string,
    extra: { form?: { button: string }; ok?: boolean } = {},
  ) => {
    setResponseStatus(event, status)
    setHeader(event, 'cache-control', 'no-store')
    setHeader(event, 'referrer-policy', 'no-referrer')
    if (wantsJson) return { ok: extra.ok ?? status < 400, message: text }
    setHeader(event, 'content-type', 'text/html; charset=utf-8')
    const self = getRequestURL(event)
    return pageLinkHtml({
      title,
      text,
      appName,
      openUrl: publicUrl(event, '/'),
      ...(extra.form
        ? { form: { action: `${self.pathname}${self.search}`, fields: {}, button: extra.form.button } }
        : {}),
    })
  }

  const p = promptLinkParams.safeParse(getRouterParams(event))
  const q = promptLinkQuery.safeParse(getQuery(event))
  if (!p.success || !q.success) return answer(400, 'This link isn’t complete', 'Open Tenzi to respond instead.')

  const { id, option } = p.data
  const { e, t } = q.data
  if (!(await verifyAgentPromptLink(await promptLinkKey(), { promptId: id, optionId: option, exp: e }, t))) {
    return answer(403, 'This link has expired', 'Open Tenzi to check if this prompt is still open.')
  }

  const prompt = await db.query.agentPrompts.findFirst({ where: eq(schema.agentPrompts.id, id) })
  if (!prompt) return answer(404, 'This prompt no longer exists', 'It may have been removed.')

  const options = parsePromptOptions(prompt.optionsJson)
  const chosen = options.find((o) => o.id === option)
  if (!chosen) return answer(400, 'Invalid option', 'That option does not exist on this prompt.')

  const statusNow = toAgentPromptResponse(prompt)
  if (statusNow.status === 'answered') {
    return answer(
      method === 'GET' ? 200 : 409,
      `Already selected: ${statusNow.selectedLabel ?? statusNow.selectedOptionId}`,
      prompt.message,
      { ok: false },
    )
  }
  if (statusNow.status === 'expired') {
    return answer(410, 'This prompt has expired', prompt.message, { ok: false })
  }

  if (method === 'GET') {
    return answer(200, `Confirm "${chosen.label}"?`, prompt.message, {
      form: { button: chosen.label },
    })
  }

  // POST: refuse cross-site form posts; ntfy and direct links send no Origin or this site's Origin.
  const origin = getHeader(event, 'origin')
  if (origin && origin !== 'null' && origin !== publicOrigin(event) && origin !== getRequestURL(event).origin) {
    return answer(403, 'Not allowed', 'Open the link directly to respond.')
  }

  const result = await respondToAgentPrompt(event, {
    promptId: prompt.id,
    optionId: chosen.id,
    actorUserId: prompt.targetUserId,
    via: 'link',
  })
  if (!result.ok) {
    return answer(result.status, result.status === 409 ? 'Already answered' : 'Could not respond', result.message, {
      ok: false,
    })
  }
  return answer(200, `Selected: ${chosen.label}`, prompt.message, { ok: true })
}
