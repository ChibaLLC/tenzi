/**
 * Requests from the chat bubble on another website (rfcs/0006-website-chat.md): the `/embed/chat` page, and the calls
 * it makes, which carry `x-tenzi-visitor`. The visitor is whoever the token says, never the browser's session: cookies
 * are dropped here, and none are set in the answer: on a website under the same domain they would replace the session of
 * whoever is signed in to Tenzi in that browser.
 */
export default defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]!.replace(/(.)\/+$/, '$1')
  const isPage = path === '/embed/chat'
  const token = getRequestHeader(event, VISITOR_HEADER)
  // The button's settings are cached and the same for everyone, so they must never carry a session cookie either.
  const isConfig = path === '/embed/config'
  if (!isPage && !isConfig && token === undefined) return

  event.context.websiteVisitor = true
  delete event.node.req.headers.cookie
  ;(event as { headers?: Headers }).headers?.delete?.('cookie')
  // At the response itself, because the page for a refused request sets its cookies after every hook.
  const response = event.node.res
  const setHeader = response.setHeader.bind(response)
  response.setHeader = (name, value) => (name.toLowerCase() === 'set-cookie' ? response : setHeader(name, value))
  if (isConfig) return

  // The page asks for its data (branding) through this server while it renders; those calls are public.
  if (!isPage && !visitorMayCall(path)) throw createError({ status: 404, message: 'Not found' })
  if (!(await websiteChatSettings()).enabled) throw createError({ status: 404, message: 'This chat is turned off' })
  if (isPage) return

  const guest = token ? await visitorOf(event, token) : null
  if (guest) {
    event.context.apiUser = toPublicUser(guest)
    event.context.sessionAccount = guest
    setEventActor(event, { type: 'user', id: guest.id, name: displayName(guest) })
  }
  // nuxt-auth-utils' session endpoint, which the page calls like any other page does.
  if (path === '/api/_auth/session') {
    if (event.method !== 'GET') throw createError({ status: 404, message: 'Not found' })
    return guest ? { user: toPublicUser(guest) } : {}
  }
})
