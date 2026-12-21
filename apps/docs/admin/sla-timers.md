# Set SLA timers

This page explains how to set targets for how soon customers get a first reply and a resolution. Tenzi times each
ticket, warns your team before a target is missed, and says when it was.

Only the team sees targets and timers. Customers never do.

## Before you begin

- You're an admin.
- You know your business hours and time zone.

## Turn them on

1. Open **Settings** > **SLA timers** and turn on **Use SLA timers**.
2. Under **Targets**, choose a **First reply** and a **Resolution** for each urgency. Choose **No target** to leave one
   out.
3. Turn on **Day and night** for an urgency that counts nights, weekends and days off too.
4. Under **Business hours**, choose the **Time zone**, your working days and their hours.
5. Select **Save**.

Until you change them, the targets are:

| Urgency   | First reply | Resolution | Counts         |
| --------- | ----------- | ---------- | -------------- |
| Normal    | 8 hours     | 40 hours   | Business hours |
| Urgent    | 2 hours     | 16 hours   | Business hours |
| Emergency | 30 minutes  | 4 hours    | Day and night  |

Timers start on tickets opened by people outside the team after you save. Earlier tickets don't get one, and a change to
the settings doesn't move timers that are already running.

## How the timers run

| Timer       | Starts                    | Stops                                                                               | Waits                                          |
| ----------- | ------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------- |
| First reply | When the ticket is opened | With the first public reply by the team. Internal notes and automations don't count | While the ticket is **Resolved** or **Closed** |
| Resolution  | When the ticket is opened | When the ticket is **Resolved** or **Closed**                                       | While the ticket is **Pending**                |

A ticket becomes **Pending** when the team replies and **Open** when the customer does, so the resolution timer waits
while you wait for the customer.

- **Reopening** a ticket starts its resolution timer again from where it stopped. If it was late, it stays late.
- **Changing the urgency** uses the new target, minus the time already used.

## Who is told

| When                          | Who                                                             | What                                            |
| ----------------------------- | --------------------------------------------------------------- | ----------------------------------------------- |
| A fifth of the target is left | The assignee, or every admin and member when nobody is assigned | A notification such as "First reply due in 25m" |
| The target is missed          | The same people                                                 | "First reply late"                              |

Tenzi checks every minute. These are ordinary notifications, so each person's
[notification preferences](/use/notifications) apply.

To do more, make an [automation](/admin/automations) that starts on **A ticket is about to miss an SLA target** or
**A ticket missed an SLA target**, such as one that adds a label or assigns the ticket. [Webhooks](/integrate/webhooks)
get the same two events.

## Limits

- There is one set of business hours for the workspace, and no list of public holidays.
- Support chats have no timers until you create a ticket from them.

## What's next

- [Work with tickets](/use/tickets)
- [Automate your work](/admin/automations)
- [Send webhooks](/integrate/webhooks)
