/** Every minute: tells the team about SLA targets that are nearly or just missed (utils/sla.ts). */
export default defineTask({
  meta: { name: 'sla:check', description: 'Warn about SLA targets' },
  async run({ context }) {
    return { result: await runJobRoute(context, '/_jobs/sla', await knownSiteOrigin()) }
  },
})
