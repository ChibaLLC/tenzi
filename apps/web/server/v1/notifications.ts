import { db } from 'hub:db'
import { agentNotifyBody } from '../../shared/utils/agent-notify'
import { runAgentNotify } from '../utils/agent-notify'

/**
 * `POST /api/v1/notifications` (MCP tool `notify_user`): lets an AI assistant or API script notify the token owner or
 * an active teammate, routing through standard notifications (`normal`) or personal paging channels (`urgent`).
 * When `options` are attached, creates an interactive `agent_prompts` record and returns `promptId` + `expiresAt`.
 */
export default defineEventHandler(async (event) => {
  const caller = await withFreshRole(await requireUser(event))
  const input = await readValidatedBody(event, agentNotifyBody.parse)
  const tokenKey = (event.context.apiTokenId as string | undefined) ?? `user:${caller.id}`

  const result = await runAgentNotify(
    {
      db,
      hitRateLimits,
      mailConfigured: async () => (await mailConfig(event)).transport !== 'none',
      sendNormal: async (userId, data) => {
        const promptMeta: NotificationPromptDTO | null = data.prompt
          ? {
              id: data.prompt.id,
              status: 'pending',
              options: data.prompt.options,
              selectedOptionId: null,
              selectedLabel: null,
              respondedVia: null,
              respondedAt: null,
              expiresAt: data.prompt.expiresAt.toISOString(),
            }
          : null
        const emailActions = data.prompt
          ? await Promise.all(
              data.prompt.options.map(async (o) => ({
                label: o.label,
                url: await agentPromptActionUrl(event, data.prompt!.id, o.id, data.prompt!.expiresAt),
              })),
            )
          : undefined
        const rows = await notify(event, userId, {
          type: 'agent',
          message: data.message,
          summary: data.summary,
          link: data.link,
          prompt: promptMeta,
          emailActions,
        })
        return { notificationId: rows[0]?.id ?? null }
      },
      sendNormalTelegramPrompt: (prompt, targetRole, link) =>
        deliverNormalPromptToTelegram(event, prompt, targetRole, link),
      sendUrgent: async (urgent) => {
        const { page, notificationId, deliveries } = await pageAgentUser(event, urgent)
        return {
          pageId: page.id,
          notificationId,
          deliveries: deliveries.map((d) => ({ channel: d.channel, status: d.status })),
        }
      },
      audit: (target, data) => audit(event, 'agent.notify', { type: 'user', id: target.id, name: target.name }, data),
    },
    caller,
    tokenKey,
    input,
  )

  if (!result.ok) {
    if (result.status === 429) throw tooManyAttempts(event, result.retryAfter ?? 60, result.message)
    throw apiError(result.status, result.code, result.message)
  }
  return result
})
