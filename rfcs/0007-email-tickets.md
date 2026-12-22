# RFC 0007: Email that turns into tickets

|        |                                                                                      |
| ------ | ------------------------------------------------------------------------------------ |
| Status | Implemented                                                                          |
| Date   | 2026-12-21                                                                           |
| Scope  | A message to your support address opens a ticket; replies go back and forth by email |

## Problem

Many customers write to an address such as `support@example.com`. Today someone copies those messages into Tenzi by
hand, and the customer has to open Tenzi to read the answer.

## Decisions

| Question                        | Decision                                                                                                                                                                  | Why                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which address                   | Each workspace has one **inbound address**. People keep writing to `support@example.com`, which forwards there                                                            | Nobody has to move their mailbox or change where their domain's email goes                                                                                                                   |
| How mail reaches Tenzi          | An HTTP endpoint that takes the raw message and a secret, on every platform. On Cloudflare, Email Routing can also hand mail straight to the Worker                       | One path to secure and test. Mail services, Postfix and a small Email Worker can all call it. IMAP would mean storing a mailbox password and polling, and Workers have no good client for it |
| Which ticket a reply belongs to | The **Reply-To** of every answer carries the ticket's number and a signature. Failing that, the thread headers, but only when the sender is the person the ticket is with | The signature can't be guessed, and headers can be made up                                                                                                                                   |
| Who the sender is               | A guest kept for that address. Never a registered account with it, nor a teammate                                                                                         | Anyone can type any From address, and sign-up doesn't prove an address, so a message must not be able to speak as the team or reach someone's account                                        |
| What a sender can read          | Nothing. A message only ever adds text; answers go to the address the ticket was opened from                                                                              | A forged sender learns nothing                                                                                                                                                               |
| Failed sender checks            | The ticket opens and the team sees **Sender not verified** unless the receiving server says DMARC passed                                                                  | Forwarding breaks SPF for honest senders, so dropping mail would lose customers                                                                                                              |
| Automatic messages              | Ignored: out-of-office replies, bounces, newsletters, and Tenzi's own mail coming back                                                                                    | They cause loops                                                                                                                                                                             |
| A "we got your message" reply   | Not sent, and no automation's reply is emailed                                                                                                                            | It would go to forged addresses and answer other robots                                                                                                                                      |
| Spam                            | The mail service filters it. A message marked as spam is ignored                                                                                                          | Tenzi shouldn't be a spam filter                                                                                                                                                             |
| Quoted text                     | The quoted history at the end of a reply is cut. A new ticket keeps everything, so a forwarded message stays whole                                                        | The ticket already has the history                                                                                                                                                           |
| Reading the message format      | [postal-mime](https://github.com/postalsys/postal-mime)                                                                                                                   | It runs on Node and Workers and has no dependencies of its own. One file uses it, so it can be swapped                                                                                       |
| Forwarding confirmation         | The code or link Gmail sends to the inbound address is shown in **Settings**                                                                                              | Otherwise nobody can finish setting up forwarding                                                                                                                                            |

## Data

- `email_contacts`: the address of each guest who wrote by email. Only the team sees it.
- `email_messages`: one row for every message in or out. It holds the message's ID (to recognise duplicates and
  threads), the address, the subject and what happened to it. The text is kept only for forwarding confirmations. Rows
  that belong to no ticket are deleted after 30 days.

Both are new tables, so the previous release runs on the new database.

## Limits of this version

- One inbound address for a workspace.
- Only tickets opened by email are answered by email. Other tickets keep their notification emails.
- People in Cc don't get the answers.
- Bounced answers aren't reported on the ticket.
