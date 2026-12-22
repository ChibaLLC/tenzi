# Connect an AI assistant

This page shows you how to connect an AI assistant, such as Claude Code, Cursor, VS Code with GitHub Copilot or
OpenAI Codex, to Tenzi through MCP (Model Context Protocol). The assistant can then find and read tickets, support
chats and tasks, reply, add internal notes, change status and assignees, and look things up in the knowledge base, as
you and within the limits you set.

To have an assistant write code that connects your product to Tenzi, use the skill instead; see
[Use an AI coding assistant](/integrate/ai-assistants).

## Before you begin

- You're on the team: an admin, member or viewer.
- For assistants configured with a token: a personal access token. Create one under **Account** > **Access tokens**; see
  [Use the API](/integrate/api#create-a-token). Its scopes decide what the assistant can do, so give only what it
  needs. With only read scopes, the assistant can look but not change anything.
- Your Tenzi address, for example `https://tickets.example.com`. The MCP server is at `/mcp` on it.

## Connect

In each example, replace `https://tickets.example.com` with your Tenzi address, and keep the token out of files you
share or commit.

**Claude Code**

```bash
claude mcp add --transport http tenzi https://tickets.example.com/mcp \
  --header "Authorization: Bearer $TENZI_TOKEN"
```

**Cursor**: in `~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project:

```json
{
  "mcpServers": {
    "tenzi": {
      "url": "https://tickets.example.com/mcp",
      "headers": { "Authorization": "Bearer tkp_…" }
    }
  }
}
```

**VS Code with GitHub Copilot**: in `.vscode/mcp.json`. VS Code asks for the token once and stores it securely:

```json
{
  "inputs": [{ "type": "promptString", "id": "tenzi-token", "description": "Tenzi access token", "password": true }],
  "servers": {
    "tenzi": {
      "type": "http",
      "url": "https://tickets.example.com/mcp",
      "headers": { "Authorization": "Bearer ${input:tenzi-token}" }
    }
  }
}
```

**OpenAI Codex**: in `~/.codex/config.toml`, with the token in the `TENZI_TOKEN` environment variable:

```toml
[mcp_servers.tenzi]
url = "https://tickets.example.com/mcp"
bearer_token_env_var = "TENZI_TOKEN"
```

Other assistants that support remote MCP servers over HTTP with a custom `Authorization` header work the same way.

**Claude, ChatGPT and other apps that connect by signing in**: add a custom connector with the address
`https://tickets.example.com/mcp` and no token. The app opens Tenzi, you sign in, choose what it may do, and
select **Allow**. It then acts as you, renewing its access by itself, until you disconnect it under **Account** >
**Access tokens**. These apps find Tenzi's sign-in through `/.well-known/oauth-protected-resource/mcp`.

## What the assistant can do

Each tool is an endpoint of the [API](/integrate/api#endpoints), and the assistant sees only the tools the token's
scopes allow.

| Tool                                                           | Does                                                                                                                                                                                                      | Scope                                         |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `whoami`                                                       | Who the token acts as, and its scopes                                                                                                                                                                     | Any                                           |
| `list_tickets`, `get_ticket`                                   | Find and read tickets with their replies                                                                                                                                                                  | `tickets:read`                                |
| `create_ticket`, `update_ticket`, `reply_to_ticket`            | Open, change and reply to tickets                                                                                                                                                                         | `tickets:write`                               |
| `delete_ticket`                                                | Delete a ticket (admins)                                                                                                                                                                                  | `tickets:write`                               |
| `list_conversations`, `get_conversation`                       | Find and read support chats                                                                                                                                                                               | `conversations:read`                          |
| `update_conversation`, `send_conversation_message`             | Assign, close, reopen and reply to chats                                                                                                                                                                  | `conversations:write`                         |
| `list_projects`, `get_project`                                 | Projects and their boards                                                                                                                                                                                 | `projects:read`                               |
| `search_tasks`, `my_tasks`, `get_task`                         | Find and read tasks                                                                                                                                                                                       | `tasks:read`                                  |
| `create_task`, `update_task`, `comment_on_task`, `delete_task` | Change tasks                                                                                                                                                                                              | `tasks:write`                                 |
| `search_articles`, `get_article`                               | Find and read knowledge base articles, published and internal                                                                                                                                             | `articles:read`                               |
| `create_article_draft`, `update_article_draft`                 | Write drafts of articles (admins and members). A person publishes them                                                                                                                                    | `articles:write`                              |
| `notify_user`                                                  | Send a notification to yourself or an active teammate (`normal` for in-app, push, email, and Telegram for interactive prompts; `urgent` to page a team member). Attach 2–5 `options` to ask for a choice. | `notifications:write`                         |
| `get_prompt_response`                                          | Read the status (`pending`, `answered`, `expired`) and chosen option of an interactive notification prompt                                                                                                | `notifications:read` or `notifications:write` |
| `list_people`                                                  | The team, for assigning and mentioning                                                                                                                                                                    | `people:read`                                 |
| `get_report`, `query_report`                                   | How support is going, and one question at a time: how many, how fast, by whom, about what (needs `reports:read`)                                                                                          |
| `list_events`                                                  | Recent changes                                                                                                                                                                                            | The area's read scope                         |

The same rules as the API apply:

- The assistant can never do more than your role allows.
- Internal notes need `notes:read` to read and `notes:write` to write.
- Email addresses need `people:read`.
- Sending notifications needs `notifications:write`. Use `urgency: "normal"` for FYI updates and `urgency: "urgent"` only when someone on the team needs to act right away. Pass 2–5 `options` to ask the user to choose; listen for `agent_prompt.responded` over the realtime hub (request a 1-minute ticket via `POST /api/realtime/ticket` with your Bearer token), webhooks, or poll `get_prompt_response`.
- Everything it changes shows in history as you.

Replies the assistant sends with `reply_to_ticket` or `send_conversation_message` reach the customer unless they're
internal notes. Tenzi tells the assistant this, and marks `delete_ticket` and `delete_task` as destructive so
assistants ask before using them. Most assistants ask you to approve each tool call; keep that on for changes.

### The knowledge base

With `articles:read`, the assistant can look for an article before it answers a customer. With `articles:write`, it can
also write drafts.

- Every article it finds is marked `published`, with the public link, or `internal`. Tenzi tells the assistant to link
  published articles in replies, and never to quote internal ones, or changes that aren't published yet, to a customer.
- These are instructions, and an assistant can get them wrong. Read a reply before you approve it.
- It can't publish, move or delete articles. What it writes stays with the team until someone selects **Publish** or
  **Publish changes**.
- It can't write over a teammate's work: if someone changed the article after the assistant read it, nothing is saved
  and it has to read the article again.

A token or connection made before these scopes existed doesn't have them: create a new token, or disconnect the
assistant and connect it again.

## Things to ask

- "What urgent tickets are open and unassigned?"
- "Summarise ticket 42 and its replies, and draft a reply as an internal note."
- "Is there a help article that answers ticket 42? Draft a reply that links it."
- "Write a knowledge base draft from how we solved ticket 42."
- "Create a task in WEB for the bug in ticket 42 and assign it to me."
- "Which of my tasks are due this week?"
- "How fast did we reply to billing tickets this month, compared with last month?"

## What's next

- [Use the API](/integrate/api)
- [Use an AI coding assistant](/integrate/ai-assistants)
- [Write in the knowledge base](/use/knowledge-base)
- [Control API access](/admin/api)
