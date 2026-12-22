/** Branding and public-form settings for this site (loaded by app/plugins/site.ts). */
export function useSite() {
  const state = useState<SiteInfo | null>('site')
  const site = computed<SiteInfo>(() => state.value ?? { name: 'Tenzi', logoUrl: null, accent: 'cobalt', website: null, captcha: null })
  async function refreshSite(next?: SiteInfo) {
    state.value = next ?? (await $fetch<SiteInfo>('/api/public/site'))
  }
  return { site, refreshSite }
}

/**
 * Where the logo leads someone who isn't signed in, on the public and sign-in pages: the website set in Branding, or the
 * host's root when the site shares a host with others (`tenzi.example.com/acme/`). Null means this site's own home.
 */
export function useBrandHref() {
  const { site } = useSite()
  const { loggedIn, registered } = useAccess()
  const { base } = useSitePaths()
  return computed(() => {
    if (loggedIn.value && registered.value) return null
    return site.value.website || (base ? '/' : null)
  })
}
