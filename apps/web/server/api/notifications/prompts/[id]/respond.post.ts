import { agentPromptIdParams, agentPromptRespondBody } from '../../../../../shared/utils/agent-notify'

/** Session-authenticated in-app response to an interactive agent prompt. Only the target recipient may respond. */
export default defineEventHandler(async (event) => {
  const user = await requireMember(event)
  const { id } = await getValidatedRouterParams(event, agentPromptIdParams.parse)
  const { optionId } = await readValidatedBody(event, agentPromptRespondBody.parse)

  const result = await respondToAgentPrompt(event, {
    promptId: id,
    optionId,
    actorUserId: user.id,
    via: 'in_app',
  })
  if (!result.ok) {
    throw createError({
      statusCode: result.status,
      message: result.message,
      data: { code: result.code, ...(result.prompt ? { prompt: result.prompt } : {}) },
    })
  }
  return result.prompt
})
