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

| Question                 | Decision                                                                                         | Why                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Targets                  | First reply and resolution, per urgency (Normal, Urgent, Emergency). Either can be left out      | Tickets already have an urgency, and it's what promises are usually made by                |
| Which tickets            | Those opened by people outside the team, from the moment SLA timers are on                       | The promise is to customers. Older tickets would all be late at once                       |
| First reply              | Ends with the first public reply by the team, not an automation's                                | An automatic "we got it" isn't an answer                                                   |
| Pausing                  | The resolution timer stands still while the ticket is **Pending**. The first reply timer doesn't | Tenzi already makes a ticket Pending when the team answers and Open when the customer does |
| Reopening                | The timer goes on where it stopped. A late one stays late                                        | Closing and reopening must not hide a miss                                                 |
| Business hours           | One schedule for the workspace, in its time zone. An urgency can count around the clock instead  | Enough for one team; several calendars can come later                                      |
| Changing the urgency     | The new target applies, minus the time already used                                              |                                                                                            |
| Changing the settings    | Applies to tickets opened afterwards                                                             | Nobody is told about misses that weren't misses when they happened                         |
| Warning                  | When a fifth of the target is left                                                               | One rule, nothing to set                                                                   |
| Who hears                | The assignee; when there is none, admins and members                                             | As for other news about a ticket                                                           |
| Who sees                 | The team only                                                                                    | A target is a goal, not a promise the customer agreed to                                   |
| Automations and webhooks | Two new events: a target is about to be missed, a target was missed                              | Assigning, labelling and raising the urgency already exist as actions                      |

## How it works

`ticket_sla` holds both clocks of a ticket and `next_notice_at`, the next moment somebody should be told something. The
event log, which hears about every change to a ticket whichever way it came, moves the clocks. A job looks every minute
for `next_notice_at` in the past. A revision number makes sure two servers never tell people twice.

The previous release ignores the table.

## Limits of this version

- No public holidays, and one schedule for everyone.
- Chats have no timers.
- No report of how often targets were met.
