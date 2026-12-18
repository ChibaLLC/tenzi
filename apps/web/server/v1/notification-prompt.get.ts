import { eq } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { agentPromptIdParams } from '../../shared/utils/agent-notify'
import { canReadAgentPrompt, toAgentPromptResponse } from '../utils/agent-prompts/core'

/**
 * `GET /api/v1/notifications/prompts/{id}` (MCP tool `get_prompt_response`): returns the current state of an
 * interactive prompt (`pending`, `answered`, or `expired`) and the user's chosen option if answered.
 * Readable only by the creator, the target recipient, or a workspace admin.
 */
export default defineEventHandler(async (event) => {
  const scopes = event.context.apiScopes as Set<string> | undefined
  if (scopes && !scopes.has('notifications:read') && !scopes.has('notifications:write')) {
    throw apiError(
      403,
      'insufficient_scope',
      'This token needs the "notifications:read" or "notifications:write" scope',
    )
  }

  const caller = await withFreshRole(await requireUser(event))
  const { id } = await getValidatedRouterParams(event, agentPromptIdParams.parse)

  const row = await db.query.agentPrompts.findFirst({
    where: eq(schema.agentPrompts.id, id),
  })
  if (!row || !canReadAgentPrompt(caller, row)) {
    throw apiError(404, 'prompt_not_found', 'Prompt not found')
  }
  return toAgentPromptResponse(row)
})
