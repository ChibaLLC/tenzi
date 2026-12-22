export interface AssistantTurn extends AssistantReply {
  question: string
  waiting?: boolean
  /** What it's doing right now. */
  step?: string
  problem?: string
  /** The change was sent: where to see it. */
  sent?: string
}

let running: AbortController | null = null

/** A conversation with the assistant, kept in this tab until it's cleared, reloaded or signed out of. */
export function useAssistant() {
  const turns = useState<AssistantTurn[]>('assistant-chat', () => [])
  const waiting = computed(() => turns.value.some((t) => t.waiting))
  // Left in the middle of an answer: it isn't coming any more.
  onMounted(() => (turns.value = turns.value.filter((t) => !t.waiting)))
  onBeforeUnmount(() => running?.abort())

  async function ask(question: string) {
    if (waiting.value) return
    const history = turns.value
      .filter((t) => t.text)
      .slice(-6)
      .map((t) => ({ question: t.question, answer: said(t).slice(0, 6000), memory: t.memory }))
    turns.value.push({
      question,
      waiting: true,
      step: 'Thinking',
      text: '',
      blocks: [],
      sources: [],
      action: null,
      memory: '',
    })
    const turn = turns.value.at(-1)!
    const mine = (running = new AbortController())
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
      const stream = await $fetch<ReadableStream<Uint8Array>>('/api/assistant', {
        method: 'POST',
        body: { question, history, timeZone },
        responseType: 'stream',
        signal: mine.signal,
      })
      for await (const event of lines(stream)) {
        if (event.type === 'step') turn.step = event.text
        else if (event.type === 'problem') turn.problem = event.message
        else {
          const { type: _, ...reply } = event
          Object.assign(turn, reply)
        }
      }
      if (!turn.text && !turn.problem) turn.problem = 'The answer stopped halfway. Try again.'
    } catch (error) {
      turn.problem = mine.signal.aborted ? 'Stopped.' : errorMessage(error)
    }
    turn.waiting = false
    if (running === mine) running = null
  }

  return {
    turns,
    waiting,
    ask,
    stop: () => running?.abort(),
    again: (turn: AssistantTurn) => {
      turns.value = turns.value.filter((t) => t !== turn)
      return ask(turn.question)
    },
    clear: () => {
      running?.abort()
      turns.value = []
    },
  }
}

/** What was said, with what became of a prepared change: "make it shorter" is about its text. */
function said(t: AssistantTurn) {
  if (!t.action) return t.text
  const { action } = t
  const text = 'text' in action ? `\n${action.text}` : ''
  return `${t.text}\n(${t.sent ? 'They sent it' : 'Not sent'}: ${action.kind} "${action.title}")${text}`
}

async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<AssistantEvent> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  while (true) {
    const { value, done } = await reader.read()
    rest += decoder.decode(value, { stream: !done })
    const whole = rest.split('\n')
    rest = whole.pop()!
    for (const line of whole) if (line) yield JSON.parse(line) as AssistantEvent
    if (done) return
  }
}
