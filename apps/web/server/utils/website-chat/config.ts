import { z } from 'zod'

/** Settings → Website chat, stored under `website-chat` (rfcs/0006-website-chat.md). */
export const websiteChatShape = z.object({
  enabled: z.boolean().default(false),
  /** Origins that may show the chat; `https://*.example.com` covers subdomains. Always normalised. */
  sites: z.array(z.string()).default([]),
  position: z.enum(WEBSITE_CHAT_POSITIONS).default('right'),
  theme: z.enum(WEBSITE_CHAT_THEMES).default('system'),
})
export type WebsiteChatSettings = z.output<typeof websiteChatShape>

export async function websiteChatSettings(): Promise<WebsiteChatSettings> {
  return (await getSetting('website-chat', websiteChatShape)) ?? websiteChatShape.parse({})
}
