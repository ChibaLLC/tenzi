/**
 * The chat bubble's page and calls never set cookies: on a website under the same domain they would replace the
 * session of whoever is signed in to Tenzi in that browser.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('beforeResponse', (event) => {
    if (isVisitorRequest(event)) removeResponseHeader(event, 'set-cookie')
  })
})
