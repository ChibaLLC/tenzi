# Use the API

This page shows you how to work with Tenzi from scripts and other tools through its REST API: read and change
tickets, support chats and tasks, use the knowledge base, and follow what happens. Calls act as you, through a personal access token.

To put a "Report a problem" button in another product for its own users, use an [integration flow](/integrate/)
instead. To get changes pushed to you as they happen, see [Receive webhooks](/integrate/webhooks).

## Before you begin

- You're on the team: an admin, member or viewer. People outside the team can't create tokens.
- Access tokens are allowed on your Tenzi. An admin can turn them off; see [Control API access](/admin/api).

## Create a token

1. Go to **Account** and find **Access tokens**.
2. Select **Create token**.
3. Enter a **Name** that says what uses it, such as "Nightly report script".
4. Choose the **Scopes**: what the token may read and change. Give only what the tool needs.
5. Choose when it **Expires**: 30 days, 90 days, 1 year or never.
6. Select **Create token**, then copy the token. It starts with `tkp_` and is shown only once.

Keep the token secret, like a password. To stop it, select **Revoke** next to it. Admins can revoke anyone's token.

The same list shows AI assistants you connected by signing in (see [Connect an AI assistant](/integrate/mcp)); revoke
one to disconnect it. Apps have tokens of their own; see [Build an app](/integrate/apps).

## What a token can do

A call needs two things: the scope of the endpoint, and a role that allows the action. A viewer's token with
`tickets:write` still can't change tickets, because viewers can't; see [Roles and permissions](/reference/roles).
Role changes apply at once.

| Scope                                       | Allows                                                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `tickets:read`, `tickets:write`             | Tickets, their replies and files                                                                                                               |
| `notes:read`, `notes:write`                 | Internal notes on tickets and support chats, and internal comments on tasks. Without `notes:read`, notes are left out of every answer.         |
| `conversations:read`, `conversations:write` | Support chats                                                                                                                                  |
| `projects:read`                             | Projects and their boards                                                                                                                      |
| `tasks:read`, `tasks:write`                 | Tasks and task comments                                                                                                                        |
| `reports:read`                              | Numbers about every ticket and support chat, with the titles of a few examples                                                                 |
| `articles:read`, `articles:write`           | Knowledge base articles: read them, published and internal; write drafts. No scope publishes, moves or deletes articles.                       |
| `people:read`                               | The team list, and email addresses anywhere. Without it, `email` fields are removed from every answer.                                         |
| `notifications:read`                        | Read interactive notification prompt responses (`GET /api/v1/notifications/prompts/{id}`) and request realtime tickets.                        |
| `notifications:write`                       | Send notifications (with optional interactive prompts) to yourself or an active teammate, read prompt responses, and request realtime tickets. |

## Make a call

Send the token in the `Authorization` header to `https://<your Tenzi>/api/v1/…`:

```bash
curl https://tickets.example.com/api/v1/tickets?status=Open \
  -H "Authorization: Bearer $TENZI_TOKEN"
```

Open a ticket and reply to it, in Node.js 18 or later:

```js
const TENZI = 'https://tickets.example.com/api/v1'
const headers = { authorization: `Bearer ${process.env.TENZI_TOKEN}`, 'content-type': 'application/json' }

const ticket = await fetch(`${TENZI}/tickets`, {
  method: 'POST',
  headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
  body: JSON.stringify({
    title: 'Disk almost full on db-2',
    info: 'Raised by the monitoring script.',
    urgency: 'Urgent',
  }),
}).then((r) => r.json())

await fetch(`${TENZI}/tickets/${ticket.id}/comments`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ body: 'Cleanup scheduled for tonight.', internal: true }),
})
```

In Python, with [Requests](https://requests.readthedocs.io):

```python
import os

import requests

TENZI = "https://tickets.example.com/api/v1"
session = requests.Session()
session.headers["Authorization"] = f"Bearer {os.environ['TENZI_TOKEN']}"

page = session.get(f"{TENZI}/tickets", params={"status": "Open"}, timeout=10).json()
for ticket in page["data"]:
    print(ticket["id"], ticket["title"])
```

Replace `https://tickets.example.com` with your Tenzi address.

## Endpoints

The full description, with every field and limit, is OpenAPI 3.1 at `/api/v1/openapi.json` on your Tenzi. Tools
such as Postman, Insomnia, n8n and Zapier's API builder can import it.

| Method   | Path                              | Does                                                                                                                                                                                                                                                                                                                                                                                              | Scope                                                  |
| -------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `GET`    | `/me`                             | Who the token acts as, and its scopes                                                                                                                                                                                                                                                                                                                                                             | Any                                                    |
| `GET`    | `/tickets`                        | List tickets, latest activity first; `status=active` for open and pending only                                                                                                                                                                                                                                                                                                                    | `tickets:read`                                         |
| `POST`   | `/tickets`                        | Open a ticket                                                                                                                                                                                                                                                                                                                                                                                     | `tickets:write`                                        |
| `GET`    | `/tickets/{id}`                   | Get a ticket with its replies, files and linked tasks                                                                                                                                                                                                                                                                                                                                             | `tickets:read`                                         |
| `PATCH`  | `/tickets/{id}`                   | Change a ticket's status, assignee, title, visibility, urgency or labels (`labelIds`)                                                                                                                                                                                                                                                                                                             | `tickets:write`                                        |
| `DELETE` | `/tickets/{id}`                   | Delete a ticket, its replies and files (admins)                                                                                                                                                                                                                                                                                                                                                   | `tickets:write`                                        |
| `POST`   | `/tickets/{id}/comments`          | Reply to a ticket, or add an internal note. `toConversation: true` also posts it in the ticket's support chat (needs `conversations:write`); `toTasks: true` also posts it on the ticket's tasks (needs `tasks:write`). Admins and members only.                                                                                                                                                  | `tickets:write`                                        |
| `GET`    | `/conversations`                  | List support chats                                                                                                                                                                                                                                                                                                                                                                                | `conversations:read`                                   |
| `GET`    | `/conversations/{id}`             | Get a support chat with its messages                                                                                                                                                                                                                                                                                                                                                              | `conversations:read`                                   |
| `PATCH`  | `/conversations/{id}`             | Assign, close or reopen a support chat                                                                                                                                                                                                                                                                                                                                                            | `conversations:write`                                  |
| `POST`   | `/conversations/{id}/messages`    | Send a message in a support chat                                                                                                                                                                                                                                                                                                                                                                  | `conversations:write`                                  |
| `GET`    | `/projects`                       | List projects                                                                                                                                                                                                                                                                                                                                                                                     | `projects:read`                                        |
| `GET`    | `/projects/{key}`                 | Get a project's board: statuses, tasks, labels and members                                                                                                                                                                                                                                                                                                                                        | `projects:read`                                        |
| `POST`   | `/projects/{key}/tasks`           | Create a task                                                                                                                                                                                                                                                                                                                                                                                     | `tasks:write`                                          |
| `GET`    | `/tasks/search`                   | Search tasks by reference or title                                                                                                                                                                                                                                                                                                                                                                | `tasks:read`                                           |
| `GET`    | `/tasks/mine`                     | Tasks assigned to you                                                                                                                                                                                                                                                                                                                                                                             | `tasks:read`                                           |
| `GET`    | `/tasks/{id}`                     | Get a task with its comments, subtasks and activity, and `support`: the ticket it was made from and that ticket's support chat                                                                                                                                                                                                                                                                    | `tasks:read`                                           |
| `PATCH`  | `/tasks/{id}`                     | Change a task                                                                                                                                                                                                                                                                                                                                                                                     | `tasks:write`                                          |
| `DELETE` | `/tasks/{id}`                     | Delete a task and its subtasks                                                                                                                                                                                                                                                                                                                                                                    | `tasks:write`                                          |
| `POST`   | `/tasks/{id}/comments`            | Comment on a task. `toTicket: true` also posts it on the task's ticket, as an internal note (`ticketAs: "note"`, the default; needs `notes:write`) or a reply (`ticketAs: "reply"`); `toConversation: true` also posts a reply in the ticket's support chat (needs `conversations:write`). Needs `tickets:write` too. Not for replies inside a thread; an internal comment can only go as a note. | `tasks:write`                                          |
| `GET`    | `/tickets/{id}/links`             | Links on a ticket                                                                                                                                                                                                                                                                                                                                                                                 | `tickets:read`                                         |
| `POST`   | `/tickets/{id}/links`             | Add a link to a ticket, or update the one with the same URL                                                                                                                                                                                                                                                                                                                                       | `tickets:write`                                        |
| `GET`    | `/tasks/{id}/links`               | Links on a task                                                                                                                                                                                                                                                                                                                                                                                   | `tasks:read`                                           |
| `POST`   | `/tasks/{id}/links`               | Add a link to a task, or update the one with the same URL                                                                                                                                                                                                                                                                                                                                         | `tasks:write`                                          |
| `DELETE` | `/links/{id}`                     | Remove a link                                                                                                                                                                                                                                                                                                                                                                                     | `tickets:write` or `tasks:write`                       |
| `GET`    | `/agent-sessions/{id}`            | An agent session and its activities (the app's own token only)                                                                                                                                                                                                                                                                                                                                    | None                                                   |
| `PATCH`  | `/agent-sessions/{id}`            | Mark a session active or complete, or set its `externalUrl`                                                                                                                                                                                                                                                                                                                                       | None                                                   |
| `POST`   | `/agent-sessions/{id}/activities` | Report a thought, action, question, response or error ([Build an agent](/integrate/apps#build-an-agent))                                                                                                                                                                                                                                                                                          | None; questions and responses need the comment's scope |
| `POST`   | `/notifications`                  | Send a notification to yourself (default) or an active teammate: `message`, optional `title`, optional relative `link` (starting with `/`), optional `userId`, `urgency` (`normal` or `urgent`), optional 2–5 interactive `options` (`{ id, label, style? }`), and optional `expiresInSec` (60–604800, default 86400). Returns `promptId` and `expiresAt` when `options` are included.            | `notifications:write`                                  |
| `GET`    | `/notifications/prompts/{id}`     | Read status (`pending`, `answered`, `expired`) and selected option for an interactive prompt (readable by creator, recipient, or admin).                                                                                                                                                                                                                                                          | `notifications:read` or `notifications:write`          |
| `GET`    | `/articles`                       | List the knowledge base's articles, without their text. `q` searches: every word must match. `status=published` searches only what customers can read; `status=internal` lists articles that aren't published.                                                                                                                                                                                    | `articles:read`                                        |
| `GET`    | `/articles/{id}`                  | Get an article with the team's text and the published text                                                                                                                                                                                                                                                                                                                                        | `articles:read`                                        |
| `POST`   | `/articles`                       | Create a draft: `title`, `body` (Markdown) and optional `parentId`. Admins and members only.                                                                                                                                                                                                                                                                                                      | `articles:write`                                       |
| `PATCH`  | `/articles/{id}`                  | Replace a draft's `title` and `body`. Send the `revision` you read: if someone changed the article since, nothing is saved and you get `409`. What customers read doesn't change. Admins and members only.                                                                                                                                                                                        | `articles:write`                                       |
| `GET`    | `/people`                         | The team: admins, members and viewers                                                                                                                                                                                                                                                                                                                                                             | `people:read`                                          |
| `GET`    | `/reports`                        | How support is going over the last `days`: tickets opened and resolved, reply times, labels, people, busy hours                                                                                                                                                                                                                                                                                   |
| `GET`    | `/reports/query`                  | One measure of tickets or chats, over any days, grouped and filtered; see [Ask for numbers](#ask-for-numbers)                                                                                                                                                                                                                                                                                     |
| `GET`    | `/labels`                         | Labels for tickets and tasks, with their descriptions                                                                                                                                                                                                                                                                                                                                             | None                                                   |
| `GET`    | `/events`                         | What happened, oldest first                                                                                                                                                                                                                                                                                                                                                                       | The area's read scope                                  |

### Ask for numbers

`GET /reports/query` counts for you, so you don't have to page through tickets. It needs `reports:read` and is for the
team only.

```bash
curl "https://tickets.example.com/api/v1/reports/query?measure=first_reply&by=assignee&from=2026-12-01&to=2026-12-22&timeZone=Africa/Nairobi" \
  -H "Authorization: Bearer $TENZI_TOKEN"
```

| Parameter | Values |
| --- | --- |
| `measure` | Required. `opened`, `resolved`, `open` (open now, whatever the days), `first_reply` and `resolution` (median minutes), or `sla_met` (percent) |
| `about` | `tickets` (default) or `chats`. Chats have only `opened`, `open` and `first_reply` |
| `by` | `day`, `week`, `month`, `weekday`, `hour`, `urgency`, `status`, `label`, `assignee` or `company` |
| `from`, `to` | Days, both included, such as `2026-12-01`. The last 30 days by default; 366 at most |
| `urgency`, `label`, `assignee`, `company` | Only these. Names, or `none` for tickets without one |
| `words` | Words that are all in the title |
| `timeZone` | Where days start and end. `UTC` by default |

The answer has the `measure` and `about` you asked for, a `unit` (`count`, `minutes` or `percent`), the `total`, the
`sample` it's worked out from, a row for each group in `rows`, and up to eight `examples`. `by=day` over more than 92
days answers by `week`; `by` in the answer says which.

Answers have the same shape as what Tenzi's own pages show, so a ticket from the API looks like a ticket on screen.

Articles (`GET /articles`, `GET /articles/{id}`) keep what customers can read apart from the team's text:

| Field                             | Type             | Description                                                                                                                       |
| --------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `status`                          | string           | `published`: anyone can read it in the help centre. `internal`: only the team can.                                                |
| `publicUrl`                       | string or `null` | Its address in the help centre while it's published.                                                                              |
| `publishedTitle`, `publishedBody` | string or `null` | What the help centre shows. `null` while it's internal. `publishedBody` only from `GET /articles/{id}`.                           |
| `title`, `body`                   | string           | The team's text. It may have changes that aren't published, so don't show it to customers. `body` only from `GET /articles/{id}`. |
| `hasUnpublishedChanges`           | boolean          | It's published, and the team's text is different.                                                                                 |
| `revision`                        | integer          | The version of the team's text. Send it back when you change the article. Not in the list.                                        |

Creating or changing an article answers with the same fields, without the texts. The API can't publish, move or delete
an article; someone on the team does that in the [knowledge base](/use/knowledge-base).

People (`GET /me`, `GET /people`, board `members`) look like this:

| Field                                      | Type             | Description                                                                                                                 |
| ------------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `id`                                       | string           | User ID, for `assigneeId` and `mentions`.                                                                                   |
| `name`                                     | string           | The name to show: their display name, else their username.                                                                  |
| `username`                                 | string or `null` | Their unique handle. Write `@username` in a comment to mention them, and send their `id` in `mentions`.                     |
| `email`                                    | string or `null` | Only with `people:read`.                                                                                                    |
| `role`, `isAdmin`, `isGuest`, `isInternal` |                  | Their role.                                                                                                                 |
| `avatarUrl`                                | string or `null` | Path of their profile picture, such as `/avatars/3f…9a.png`, relative to your Tenzi address. `null`: show initials.         |
| `suspended`                                | boolean          | An admin suspended them. `/people` still lists them, so names on old work resolve, but they can't be assigned or mentioned. |

Comments also carry `authorAvatarUrl`.

## Conventions

- **JSON in and out.** Endpoints that take files (opening a ticket, replies, chat messages, task comments) also accept
  `multipart/form-data` with the same fields and up to 10 `files` of 32 MB each.
- **Lists** answer `{ "data": [...], "total": 120, "page": 1, "pageSize": 20, "nextPage": 2 }`. Ask for the next page
  with `?page=2`; `nextPage` is `null` on the last one. `pageSize` is at most 100.
- **Retries.** Send an `Idempotency-Key` header (any unique text, such as a UUID) with a JSON `POST`. If you send the
  same request with the same key again within 24 hours, Tenzi answers with the first result, marked
  `Idempotent-Replayed: true`, instead of doing it twice. The same key with a different body is refused with `422`.
- **Errors** are JSON: `{ "statusCode": 403, "message": "This token needs the \"notes:write\" scope", "data": { "code": "insufficient_scope" } }`.
  `message` says how to fix it; `data.code` is stable. Validation errors answer `400` with a list of problems in
  `message`.
- **Rate limits.** About 600 requests a minute per token by default. Every answer has `RateLimit-Limit`,
  `RateLimit-Remaining` and `RateLimit-Reset` headers; over the limit, you get `429` with `Retry-After`. After 30 calls
  with an unknown token in 15 minutes, calls with unknown tokens from that network address get `429` too; valid tokens
  keep working.
- **Versions.** `/api/v1` only grows: fields and endpoints are added, never removed or changed. A breaking change would
  come as `/api/v2`.

| Status | `data.code`              | Cause                                                                                                                      |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `401`  | `unauthenticated`        | No token, or not a `tkp_` token. Browser session cookies don't work here.                                                  |
| `401`  | `invalid_token`          | The token is wrong, revoked, or its owner was deleted.                                                                     |
| `401`  | `token_expired`          | Create a new token.                                                                                                        |
| `403`  | `tokens_disabled`        | An admin turned access tokens off.                                                                                         |
| `403`  | `account_suspended`      | An admin suspended the token's owner. The token works again if they're reactivated.                                        |
| `403`  | `app_disabled`           | An app's token: an admin turned the app off or uninstalled it.                                                             |
| `403`  | `app_only`               | Agent sessions: use the app's own token.                                                                                   |
| `403`  | `insufficient_scope`     | The token lacks the scope named in `message`.                                                                              |
| `403`  | None                     | Your role doesn't allow it, for example a viewer changing a ticket.                                                        |
| `404`  | `not_found`              | No such endpoint. Missing tickets and tasks answer `404` too, with a message.                                              |
| `409`  | `article_changed`        | Someone changed the article after the `revision` you sent. Get it again and make your change to the newer text.            |
| `422`  | `idempotency_key_reused` | The `Idempotency-Key` was used for a different request.                                                                    |
| `429`  | `rate_limited`           | Over the per-token limit, or 30 calls with unknown tokens from your address in 15 minutes. Wait for `Retry-After` seconds. |

## Follow what happens

`GET /api/v1/events` lists changes oldest first: the same events [webhooks](/integrate/webhooks) receive. Pass the
`next` value from one answer as `after` in the next call to get only what's new. Filter with
`types=ticket.created,ticket.updated`. Events are kept 30 days.

```bash
curl "https://tickets.example.com/api/v1/events?after=evt_01m8c3…&types=ticket.created" \
  -H "Authorization: Bearer $TENZI_TOKEN"
```

Each event type needs the read scope of its area, such as `tickets:read` for `ticket.*`, and internal notes need
`notes:read`. Listing events is for the team only.

## What's next

- [Receive webhooks](/integrate/webhooks)
- [Connect an AI assistant (MCP)](/integrate/mcp)
- [Use an AI coding assistant](/integrate/ai-assistants)
- [Write in the knowledge base](/use/knowledge-base)
- [Roles and permissions](/reference/roles)
