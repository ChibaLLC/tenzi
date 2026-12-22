/**
 * A one-time ticket to open the realtime connection (`/_realtime/ws?ticket=…`, `/_realtime/sse?ticket=…`) without a
 * session cookie: used by desktop/mobile apps and by API/MCP agents authenticating with a Bearer token
 * (`notifications:write` or `notifications:read`) to receive `agent_prompt.responded` events in real time.
 * Valid for one minute and opens one connection.
 */
export default defineEventHandler(async (event) => {
  const authHeader = getRequestHeader(event, 'authorization') ?? ''
  let userId: string
  // The apps' own sign-in looks like an API token, but is as good as a session (server/middleware/2.native-token.ts).
  if (!currentAppGrant(event) && /^Bearer\s+tk[poa]_/i.test(authHeader)) {
    const { user, scopes } = await authenticateToken(event)
    if (!scopes.includes('notifications:write') && !scopes.includes('notifications:read')) {
      throw apiError(
        403,
        'insufficient_scope',
        'This token needs the "notifications:write" or "notifications:read" scope to open a realtime stream',
      )
    }
    userId = user.id
  } else {
    // Visitors in the chat bubble on another website are guests, and have no cookie to open the socket with.
    const user = isVisitorRequest(event) ? await requireUser(event) : await requireMember(event)
    userId = user.id
  }
  setHeader(event, 'cache-control', 'no-store')
  return newRealtimeTicket(userId, currentAppGrant(event))
})
