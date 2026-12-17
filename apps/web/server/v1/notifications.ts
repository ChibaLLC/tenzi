import { db } from 'hub:db'
import { agentNotifyBody } from '../../shared/utils/agent-notify'
import { runAgentNotify } from '../utils/agent-notify'

/**
 * `POST /api/v1/notifications` (MCP tool `notify_user`): lets an AI assistant or API script notify the token owner or
 * an active teammate, routing through standard notifications (`normal`) or personal paging channels (`urgent`).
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
      sendNormal: (userId, data) => notify(event, userId, data),
      sendUrgent: async (urgent) => {
        const { page, deliveries } = await pageAgentUser(event, urgent)
        return {
          pageId: page.id,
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
