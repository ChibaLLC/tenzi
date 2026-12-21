import { z } from 'zod'

const body = z.object({
  enabled: z.boolean(),
  sites: z
    .array(z.string().trim().max(300))
    .max(WEBSITE_CHAT_MAX_SITES, `At most ${WEBSITE_CHAT_MAX_SITES} sites`)
    .transform((list, ctx) => {
      const sites = new Set<string>()
      for (const value of list.filter(Boolean)) {
        const site = normaliseSite(value)
        if (!site) {
          ctx.addIssue({
            code: 'custom',
            message: `“${value}” isn’t a website address. Enter it like https://www.example.com`,
          })
          return z.NEVER
        }
        sites.add(site)
      }
      return [...sites]
    }),
  position: z.enum(WEBSITE_CHAT_POSITIONS),
  theme: z.enum(WEBSITE_CHAT_THEMES),
})

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const input = await readValidatedBody(event, body.parse)
  if (input.enabled && !input.sites.length)
    throw createError({ status: 400, message: 'Add the website the chat goes on first' })
  const current = await websiteChatSettings()
  await setSetting('website-chat', input)
  const changes = auditChanges(current, input)
  if (changes.changed?.length)
    await audit(
      event,
      'settings.website_chat.updated',
      { type: 'settings', id: 'website-chat', name: 'Website chat' },
      changes,
    )
  return { ...input, snippet: websiteChatSnippet(publicRoot(event)) }
})
