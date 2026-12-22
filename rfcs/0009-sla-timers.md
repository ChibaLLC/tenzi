# RFC 0009: SLA timers

|        |                                                                       |
| ------ | --------------------------------------------------------------------- |
| Status | Implemented                                                           |
| Date   | 2026-12-21                                                            |
| Scope  | Targets for the first reply and the resolution of tickets, by urgency |

## Problem

A team promises customers an answer within some time, and has nothing that says which ticket is about to break the
promise.

## Decisions

| Question                 | Decision                                                                                                                                                                    | Why                                                                                                                     |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Targets                  | First reply and resolution, per urgency (Normal, Urgent, Emergency). Either can be left out                                                                                 | Tickets already have an urgency, and it's what promises are usually made by                                             |
| Which tickets            | Those opened by people outside the team, from the moment SLA timers are on                                                                                                  | The promise is to customers. Older tickets would all be late at once                                                    |
| First reply              | Ends with the first public reply by the team, not an automation's                                                                                                           | An automatic "we got it" isn't an answer                                                                                |
| Pausing                  | The resolution timer stands still while the ticket is **Pending**. The first reply timer doesn't                                                                            | Tenzi already makes a ticket Pending when the team answers and Open when the customer does                              |
| Reopening                | The timer goes on where it stopped. A late one stays late                                                                                                                   | Closing and reopening must not hide a miss                                                                              |
| Business hours           | One schedule for the workspace, in its time zone. An urgency can count around the clock instead                                                                             | Enough for one team; several calendars can come later                                                                   |
| Changing the urgency     | The new target, and whether it counts around the clock, apply minus the time already used. Nothing restarts what is done                                                    | Lowering and raising the urgency again must not hide time already used                                                  |
| Changing the settings    | Applies to tickets opened afterwards: each ticket keeps the business hours it was opened with. Turning the timers off stops new timers and the news, not the timers running | Nobody is told about misses that weren't misses when they happened, nor about tickets settled while the timers were off |
| Warning                  | When a fifth of the target is left                                                                                                                                          | One rule, nothing to set                                                                                                |
| Who hears                | The assignee while they're an admin or member; otherwise admins and members                                                                                                 | As for other news about a ticket. Never anyone outside the team, nor an app                                             |
| Who sees                 | The team only                                                                                                                                                               | A target is a goal, not a promise the customer agreed to                                                                |
| Automations and webhooks | Two new events: a target is about to be missed, a target was missed                                                                                                         | Assigning, labelling, commenting and notifying already exist as actions                                                 |

## How it works

`ticket_sla` holds both clocks of a ticket, the business hours it was opened with (`calendar`) and `next_notice_at`, the
next moment somebody should be told something. The event log, which hears about every change to a ticket whichever way
it came, moves the clocks. A job looks every minute for `next_notice_at` in the past, checks the clocks against the
ticket as it is, and tells people about at most 20 tickets a run. A revision number makes sure two servers never tell
people twice. Sending the notification and recording the event (webhooks, automations) fail separately.

An automation's public reply doesn't end the first reply timer, but it makes the ticket Pending like any reply by the
team, which pauses the resolution timer. That is documented rather than changed: Pending means "waiting on the
customer" everywhere in Tenzi.

The previous release ignores the table.

## Limits of this version

- No public holidays, and one schedule for everyone.
- Chats have no timers.
- No report of how often targets were met.
