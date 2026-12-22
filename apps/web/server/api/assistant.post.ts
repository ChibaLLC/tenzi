/** The assistant: looks things up as the person asking, and prepares changes for them. Answers as it goes, a line of JSON each. */
export default defineEventHandler(async (event) => {
  const user = await requireInternal(event)
  const input = await readValidatedBody(event, assistantBody.parse)
  const run = await startAssistant(event, user, input)
  const encoder = new TextEncoder()
  let open = true
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: AssistantEvent) => open && controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
      await run(
        (text) => send({ type: 'step', text }),
        () => open,
      ).then(
        (reply) => reply && send({ type: 'reply', ...reply }),
        (error) => send({ type: 'problem', message: assistantProblem(error) }),
      )
      if (open) controller.close()
      open = false
    },
    cancel() {
      open = false
    },
  })
  setHeader(event, 'content-type', 'application/x-ndjson; charset=utf-8')
  setHeader(event, 'cache-control', 'no-store')
  // Proxies such as nginx hold a stream back otherwise.
  setHeader(event, 'x-accel-buffering', 'no')
  return stream
})
