/** Node: stores what is being written before the server stops. */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('close', async () => {
    await saveOpenArticles()
  })
})
