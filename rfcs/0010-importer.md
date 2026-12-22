# RFC 0010: An importer

|        |                                                                      |
| ------ | -------------------------------------------------------------------- |
| Status | Implemented                                                          |
| Date   | 2026-12-21                                                           |
| Scope  | Bringing people, tickets, comments and attachments in from elsewhere |

## Problem

A team that already has a help desk can't move to Tenzi without losing its history.

## Decisions

| Question                                    | Decision                                                                                                                                                               | Why                                                                                                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Formats                                     | Tenzi's own CSV files, Zendesk's JSON export, and Tenzi's export ZIP                                                                                                   | CSV can be made from anything; Zendesk is the most common origin                                                                                          |
| Where files are read                        | In the admin's browser, which sends rows to the server in small batches                                                                                                | An export can be gigabytes. A Worker has 128 MB of memory and a request limit; a browser reads a ZIP piece by piece. Nothing needs storing or cleaning up |
| Resuming                                    | Choose the same file again: what is already in Tenzi is skipped                                                                                                        | One rule for "it stopped", "run it twice" and "there is a newer export"                                                                                   |
| How rows are recognised                     | `import_key` on users, tickets, comments and attachments: the import's name and the row's ID there. Unique, so two browsers can't add a row twice                      | No second table to keep in step                                                                                                                           |
| Preview                                     | Counts, the rows that can't be imported and why, and the first tickets, before anything is sent                                                                        |                                                                                                                                                           |
| Notifications                               | None. Rows are written directly, without the events that start emails, realtime, automations, webhooks, SLA timers or paging                                           | Old news isn't news                                                                                                                                       |
| Customers                                   | Matched by email address, or added as people outside the team without a password                                                                                       | They can set one with **Forgot password** and find their old tickets                                                                                      |
| Teammates                                   | Matched by email address, or added as suspended viewers                                                                                                                | Their names stay on their replies; a file never gives anyone access                                                                                       |
| Existing people                             | Never changed                                                                                                                                                          |                                                                                                                                                           |
| Visibility                                  | Every ticket is private                                                                                                                                                | A file can't publish something                                                                                                                            |
| One name, one source                        | A ticket or comment already imported under the name must have the same creation time, and a person known only by an ID the same name; otherwise the request is refused | Two files under one name would put one system's replies and files on the other's tickets                                                                  |
| Zendesk tickets nobody showed the requester | No public comment: no requester here, an internal note says who it was. Without comments, the description is public only when the requester wrote it                   | When in doubt, keep it from the customer                                                                                                                  |
| Comments without an `internal` column       | All internal, and the preview says so                                                                                                                                  | Same                                                                                                                                                      |
| Tickets, labels and followers               | Written in one batch (a transaction on D1 and libsql)                                                                                                                  | A retry would otherwise skip a ticket left without its followers                                                                                          |
| Audit log                                   | The page records start and end; a request that writes rows records a start too, at most once an hour per admin and name                                                | An import sent without the page is still on record, without an entry per batch                                                                            |

## Limits of this version

- The page has to stay open while it runs.
- Zendesk's export has no attachments, only links to them. The links are kept in the text.
- From a Tenzi export: people, tickets, comments, labels and their files. Projects, chats, the knowledge base and
  settings aren't imported.
