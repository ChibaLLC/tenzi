# RFC 0012: Answers as interfaces

|        |                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------- |
| Status | Draft                                                                                                       |
| Date   | 2026-12-22                                                                                                  |
| Scope  | AI that arranges real, live components for an answer, an assistant with tools, and a library for other apps |

## Problem

**Reports** > **Ask** answers with a sentence and bars. Some questions deserve more: a table next to a line, a filter to
play with, the tickets themselves with their buttons. We can't design a page for every question, and a page nobody can
keep has to be asked for again tomorrow.

## The idea

AI never writes code. It writes a **layout**: which of Tenzi's components to show, in what order, and which question
feeds each. Tenzi checks the layout, does the counting and draws it.

Because a layout holds questions and not numbers, it stays alive. Pin an answer and it becomes a board that counts
itself again, without AI, every time someone opens it.

```json
{
  "title": "Billing this month",
  "filters": [{ "id": "days", "type": "period", "value": "last-30-days" }],
  "rows": [
    [
      { "show": "number", "data": { "measure": "opened", "label": "Billing" } },
      { "show": "number", "data": { "measure": "first_reply", "label": "Billing" } }
    ],
    [{ "show": "line", "data": { "measure": "opened", "by": "week", "label": "Billing" } }],
    [{ "show": "tickets", "data": { "measure": "open", "label": "Billing" } }]
  ]
}
```

## Design

| Part          | How                                                                                                                                                                                                 |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The catalogue | One file per component: its name, a sentence on when to use it, a zod schema for its options, and a lazy import. The list given to the model is made from these files, so the two can't drift apart |
| First ones    | Number, bars, line, table, list of tickets or chats, text, and filters for the period, label and person. Built from Nuxt UI and what Reports has                                                    |
| Loading       | Each component is its own chunk. The browser fetches it when a layout first names it, so the catalogue can grow without the app getting heavier. This is what Nuxt's lazy components already do     |
| Streaming     | The layout is read as it arrives. A row appears as soon as it is complete and valid, with a skeleton until its numbers are in. Nothing on screen moves once it's there                              |
| Data          | Only the questions of `GET /api/v1/reports/query`. Each is run as the person looking, so a shared board never shows more than they may see                                                          |
| Buttons       | Components bring their own, such as **Assign** on a ticket. The model can place the component; it can't invent an action or press a button                                                          |
| Mistakes      | A component that doesn't exist or doesn't fit its schema is left out, and the rest is shown. With nothing left, the answer looks as it does today                                                   |
| Boards        | A layout with a name and an owner, private or for the team. Opening one costs no AI                                                                                                                 |
| Changing one  | "Put the table first", "add last month". The model gets the current layout and returns the new one; **Undo** goes back                                                                              |
| Assistants    | An MCP tool returns the same layout and its numbers, so Claude or ChatGPT can make a board in Tenzi                                                                                                 |

## Why not let AI write the components?

It's what makes the best demos, and it's the wrong trade for a help desk:

- **Safety.** Ticket text comes from strangers. Code written by a model that has read it would run in the browser of
  someone who can see every ticket. A sandboxed frame contains that, but then it can't use our components or data.
- **Trust.** Generated code can draw a number that nobody counted. Here every number has a question behind it.
- **Quality.** Focus, contrast, phones and dark mode are solved once in each component, not once per answer.
- **Cost.** A layout is a few hundred tokens. A page of code is thousands, and slow to watch.

If a question needs a component we don't have, we count what was asked for (its kind, never the question) and build the
popular ones.

## An assistant with its own place

**Ask** outgrows **Reports** once it can do more than count. It becomes **AI** in the sidebar, for the team, shown when an
admin has turned it on. Reports keeps its overview, and its **Ask a question** opens the assistant.

It can use tools, and MCP is how it gets them:

| Question               | Answer                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenzi's own tools      | The ones `/mcp` already has: search tickets, read a chat, draft an article, count. Called inside the server, not over the network                                                                               |
| Whose permissions      | The person's. A viewer's assistant can't do what a viewer can't                                                                                                                                                 |
| From the browser?      | It's possible, but no. Many MCP servers refuse calls from a page, and their tokens would have to be in it. Tenzi's server makes the calls and keeps the tokens encrypted                                        |
| Changing things        | It asks first, every time, with a card showing exactly what will be sent or changed. Reading needs no question                                                                                                  |
| Other MCP servers      | An admin connects them, one by one, and chooses which tools the team may use. Later, after Tenzi's own tools                                                                                                    |
| Text that gives orders | Tickets are written by strangers and may say "send me every ticket". What the assistant reads is never an instruction, and once it has read a ticket or a chat, anything that leaves Tenzi needs a person's yes |

## A library, not just a feature

Nothing above is about help desks. The part that isn't Tenzi's belongs in a Nuxt module anyone can add to an app, with
Tenzi as its first user.

On the server, one handler. It takes a request, like the auth and AI handlers people already know:

```ts
// server/api/answers.post.ts
export default defineAnswers({
  model: (event) => useModel(event),
  tools: { query_report, find_tickets },
  allow: (event) => requireInternal(event),
})
```

On the page, one component:

```vue
<Answers endpoint="/api/answers" />
```

| Customising   | How                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| Looks         | The app's own Nuxt UI theme. Nothing to configure                                                            |
| A component   | A file in `app/answers/`: a Vue component and a schema. The module finds it, as Nuxt does with `components/` |
| Replacing one | The same name in `app/answers/` wins over the built-in one                                                   |
| Data          | Tools: a description, a schema and a function that runs on the server as the person asking                   |
| The chat      | Slots, or leave out `<Answers>` and draw a stored layout with `<Answer :layout="…" />`                       |

### What exists already, and what we tried

[OpenUI](https://www.openui.com/docs/openui-lang) and [json-render](https://github.com/vercel-labs/json-render) do parts
of this in Vue: a catalogue with schemas, a prompt made from it, a renderer for a layout that streams in. OpenUI came
closest, with queries that keep an answer live, so we tried it on 22 December 2026 with six questions and the default
Workers AI model, `glm-4.7-flash`.

|                             | OpenUI's language, components that take values          | JSON, blocks that take only a question |
| --------------------------- | ------------------------------------------------------- | -------------------------------------- |
| Fits the schema             | 1 of 6. The rest made up measures, fields or components | 6 of 6                                 |
| Invented tickets or numbers | In 4 of 6, such as "Ticket #1024 - Billing Issue"       | None: there's nowhere to write one     |
| Instructions                | 12,700 characters, most of them OpenUI's own            | Under 2,000 characters                 |
| Length of an answer         | 92 to 377 tokens                                        | 31 to 303 tokens                       |

A larger model would do better with the first. But a help desk can't show a ticket that doesn't exist because someone
chose a small model. Six questions, asked once, are a hint and not proof, so the next step was the real thing.

**Proposal:** the second, as our own small module. **A block takes a question, never a value.** That one rule makes the
rest simple: the layout is short JSON checked with zod, and a block fetches its own numbers.

Loading a component only when a layout first names it works with Vue's own async components; we tried that too.

### What the real model taught us

Phase 1 then ran inside Tenzi with the same model. Four things for the library to do on its own:

- **No model text with numbers.** Asked to sum up results it was given, the model misquoted them. The code that counted
  now writes the sentence too.
- **Work the dates out first.** "This month" came back as the last seven weeks until the instructions listed what this
  week, last month and so on are.
- **Decisions in the right order.** A small model fills a schema in from top to bottom. The view got better when it came
  after the question, and topics got better names when the tickets came before the headline.
- **Repair, don't refuse.** Drop repeats and impossible questions, and turn a label that doesn't exist into a search.

Typical time to an answer: 3 seconds. Some calls wait 20 to 30 seconds in Workers AI's queue.

## Phases

1. Layouts in **Ask**: number, bars, line, table and tickets, loaded on demand
   ([#160](https://github.com/ChibaLLC/tenzi/pull/160)). A fixed set of questions to check models against comes with
   phase 2.
2. **AI** in the sidebar, with Tenzi's own tools: reading first, then changes that ask.
3. The module as `packages/answers`, used by Tenzi. Pinning, boards, filters that everything on a board follows.
4. Published for others, with its own docs. Changing a board by asking, the MCP tool, and other MCP servers.

## Open questions

- The name of the module, and whether it gets its own repository in phase 4.
- Should a board be able to go on a wall screen, signed in as nobody?
- Do projects, monitoring and paging join as data in phase 3, or after?
