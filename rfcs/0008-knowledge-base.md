# RFC 0008: A knowledge base

|        |                                                                                         |
| ------ | --------------------------------------------------------------------------------------- |
| Status | Implemented                                                                             |
| Date   | 2026-12-21                                                                              |
| Scope  | Nested articles the team writes together, and a public help centre made of some of them |

## Problem

A team answers the same questions again and again, and keeps its own notes somewhere else. It needs one place to write
them down, and a way to show some of them to customers.

## Decisions

| Question                   | Decision                                                                                                                                                                              | Why                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Name                       | **Knowledge base**, made of **articles**; the public side is the **help centre**                                                                                                      | "Pages" already means on-call pages in Tenzi                                                                              |
| Editor                     | Nuxt UI's `UEditor` with its menus and drag handle, plus TipTap's own table and task list                                                                                             | It's part of the UI kit. The two extensions are the same version as the TipTap inside it, and have to be updated together |
| Storage                    | Markdown, shown with the same renderer and rules as comments                                                                                                                          | It exports cleanly, and raw HTML never runs                                                                               |
| Tables                     | What Markdown can write: a header row, one line in a cell, one alignment for a column, no merged cells. Everything else is made to fit as it's written or pasted                      | What is on the screen is what is saved                                                                                    |
| Text the editor can't hold | Edited as plain Markdown, when opening it in the editor would change something: words, ticks, nesting, cells or alignment, or when it has HTML                                        | Opening an article must never change it, and HTML never runs                                                              |
| Structure                  | Any article can hold others. Drag them, or use **Move**                                                                                                                               | One idea instead of folders and pages                                                                                     |
| Who can see an article     | Everyone on the team, viewers included. People outside see only what was published                                                                                                    | Drafts and internal notes stay inside without a setting to forget                                                         |
| Who can write and publish  | Admins and members                                                                                                                                                                    | The same people who can publish tickets                                                                                   |
| Drafts                     | Publishing copies the title and text. Later edits stay with the team until **Publish changes**                                                                                        | Nobody reads a half-written sentence, and there's no second document to keep in step                                      |
| Two people editing         | They write together ([RFC 0011](0011-article-coediting.md)). Where that can't connect, saving names the version it started from, and the person chooses when someone else saved first | Nobody's words are lost                                                                                                   |
| Images                     | Attachments of an article. The public gets one only while a published text uses it; deleting keeps those another article uses                                                         | A picture in a draft must not leak                                                                                        |
| Search                     | Every word must match the title or the text                                                                                                                                           | The database search Tenzi already uses, on both platforms                                                                 |
| Suggestions                | Published articles that match the title of a new ticket or the subject of a new chat                                                                                                  | Some questions answer themselves. It stays out of the way: at most three links                                            |

## For AI

Added after the first version.

| Question                       | Decision                                                                                                                                                          | Why                                                       |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| What an assistant may do       | Search, read and write drafts through the API and MCP (`articles:read`, `articles:write`). Publishing, moving and deleting have no endpoint                       | A person reads what customers will read                   |
| Telling public from internal   | Every answer has `status`; the published text has its own fields, apart from the team's                                                                           | A published article can have changes nobody has published |
| Two writers                    | The same revision check as the pages: an older revision answers 409. A saved change joins those who have the article open ([RFC 0011](0011-article-coediting.md)) | An assistant never writes over a person                   |
| Tenzi's own drafts             | Up to three articles that share words with the ticket, given to the model as untrusted text and listed for the person                                             | No index to build, and the same search on both platforms  |
| Articles in a customer's reply | Only published copies are read from the database                                                                                                                  | What isn't in the prompt can't leak                       |

## Data

One new table, `articles`, with the draft and the published text side by side, and a new nullable column
`attachments.article_id`. The previous release ignores both.

## Limits of this version

- No history of earlier versions.
- No access rules for a single article within the team.
- The help centre has one language.
