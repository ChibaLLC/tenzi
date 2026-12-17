/** A signed interactive agent prompt option link: records the chosen option once (utils/agent-prompts.ts). */
export default defineEventHandler((event) => handleAgentPromptLink(event, 'POST'))
