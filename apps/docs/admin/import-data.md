# Import data

This page explains how to bring people, tickets, comments and attachments into Tenzi from CSV files, from Zendesk or
from another Tenzi.

Nobody gets an email or a notification about imported data, and automations, webhooks, AI triage and
[SLA timers](/admin/sla-timers) don't start on it.

## Before you begin

- You're an admin.
- You have the files, prepared as described below for [CSV](#csv-files), [Zendesk](#zendesk) or
  [Tenzi](#another-tenzi).
- Your team has joined. Someone the import adds first can't be invited afterwards: reactivate their account and change
  their role on the **Members** page instead, and they choose a password with **Forgot password**.
- For a large import, use a computer that can stay on: the page has to stay open.

## Import

1. Open **Settings** > **Import data** and choose your files, or drop them on the page. Your browser reads them; nothing
   is sent yet.
2. Check what was found: how many people, tickets, comments and attachments, the first tickets, and under **Left out or
   changed** what can't be imported as it is, with the line it's on.
3. Leave the **Name of this import** as it is, or change it when you import from two systems of the same kind.
4. Select **Import** and keep the page open.

If it stops, for example because the connection drops, select **Go on**. If you closed the page, choose the same files
again. What is already in Tenzi is skipped, so you can run an import as often as you like, and later with a newer export
to add only what's new. Tickets that were imported before aren't updated.

The [audit log](/admin/audit-log) records when an import started and finished.

## What happens to the data

| Data        | Becomes                                                                                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customers   | The person with the same email address, or a new person outside the team. New people have no password; they can choose one with **Forgot password** and then see their old tickets. |
| Your team   | The teammate with the same email address. Anyone else who worked there is added as a **suspended** viewer: their name stays on their replies, and they can't sign in.               |
| Tickets     | Private tickets with their status, urgency, labels and dates. They're assigned only to people who are in your team now.                                                             |
| Comments    | Replies and internal notes, with their dates. Only the team sees internal notes.                                                                                                    |
| Attachments | Files on the ticket or comment, up to 32 MB each.                                                                                                                                   |

Accounts that already exist are never changed. Tickets get new numbers.

## CSV files

Make up to four files with these names, and put them in one ZIP file or choose them together. Only `tickets.csv` or
`people.csv` is required. The first line has the names of the columns, in any order; other columns are ignored.

**tickets.csv**

| Column                  | Required | Value                                                                 |
| ----------------------- | -------- | --------------------------------------------------------------------- |
| `id`                    | Yes      | The ticket's ID in the old system. Must be different for each ticket. |
| `title`                 | Yes      | Up to 140 characters.                                                 |
| `created_at`            | Yes      | A date such as `2026-01-31T09:30:00Z`. Without a time zone it's UTC.  |
| `description`           | No       | Text or Markdown.                                                     |
| `status`                | No       | `open`, `pending`, `resolved` or `closed`.                            |
| `urgency`               | No       | `normal`, `urgent` or `emergency`.                                    |
| `requester`, `assignee` | No       | An email address, or an `id` from `people.csv`.                       |
| `labels`                | No       | Separated by semicolons. New labels are created.                      |
| `updated_at`            | No       | A date.                                                               |

**comments.csv**

| Column       | Required | Value                                           |
| ------------ | -------- | ----------------------------------------------- |
| `id`         | Yes      | Must be different for each comment.             |
| `ticket`     | Yes      | The `id` of its ticket.                         |
| `body`       | Yes      | Text or Markdown.                               |
| `created_at` | Yes      | A date.                                         |
| `author`     | No       | An email address, or an `id` from `people.csv`. |
| `internal`   | No       | `yes` for an internal note.                     |

**people.csv** gives people names. Without it, people are named after their email address.

| Column                          | Required | Value                                                               |
| ------------------------------- | -------- | ------------------------------------------------------------------- |
| `email`                         | Yes      | The column must be there; it can be empty for someone with an `id`. |
| `id`                            | No       | To use in the other files.                                          |
| `name`, `company`, `created_at` | No       |                                                                     |
| `role`                          | No       | `team` for someone who worked in support, otherwise `customer`.     |

**attachments.csv** needs a ZIP file that holds the attachments too.

| Column                           | Required | Value                                                         |
| -------------------------------- | -------- | ------------------------------------------------------------- |
| `file`                           | Yes      | The path of the file in the ZIP, such as `files/invoice.pdf`. |
| `ticket` or `comment`            | Yes      | The `id` of what it belongs to.                               |
| `name`, `uploader`, `created_at` | No       |                                                               |

For example:

```csv
id,title,description,status,urgency,requester,assignee,created_at
1042,Printer smokes,It started this morning.,open,urgent,jane@example.com,ada@example.com,2026-01-31T09:30:00Z
```

## Zendesk

1. In Zendesk, ask its support to turn on data exports if you don't have them; not every plan does.
2. Export **tickets** and **users** as JSON, and **organizations** if you want people's companies.
3. In Tenzi, choose all the ZIP files together.

| In Zendesk                | In Tenzi                                          |
| ------------------------- | ------------------------------------------------- |
| New, Open                 | **Open**                                          |
| Pending, On-hold          | **Pending**                                       |
| Solved                    | **Resolved**                                      |
| Low, Normal, High, Urgent | **Normal**, **Normal**, **Urgent**, **Emergency** |

Good to know:

- Zendesk's export holds links to attachments, not the files. The links are kept in the text, and work as long as your
  Zendesk account does.
- Tags, custom fields, deleted tickets and help centre articles aren't imported.
- Zendesk leaves the comments out of tickets larger than 1 MB. The page tells you how many there are.
- When a ticket began with an internal note, its description says so and the note stays internal.

## Another Tenzi

Choose the ZIP file from **Settings** > **Export data** on the other server; see [Export data](/admin/export-data).

People, companies, tickets, labels, comments and their attachments are imported. Projects, chats, the knowledge base,
apps and settings aren't.

## What's next

- [Export data](/admin/export-data)
- [Manage members](/admin/members)
- [Turn email into tickets](/admin/email-tickets)
