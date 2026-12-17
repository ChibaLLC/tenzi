/** A signed interactive agent prompt option link: shows a confirmation page so link scanners don't auto-select. */
export default defineEventHandler((event) => handleAgentPromptLink(event, 'GET'))
