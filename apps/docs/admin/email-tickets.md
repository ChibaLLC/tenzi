# Turn email into tickets

This page explains how to have messages to your support address open tickets in Tenzi. Your team answers on the ticket,
and the customer gets the answer by email. When they reply, it lands on the same ticket.

It works like this:

1. A customer writes to `support@example.com`, as they do today.
2. Your mailbox forwards the message to your **inbound address**, such as `support@in.example.com`.
3. The service that receives mail for that address passes it to Tenzi.

## Before you begin

- You're an admin.
- Tenzi [can send email](/admin/email), so your answers reach the customer.
- You can set up forwarding for your support address.
- You have a subdomain you can receive email on, such as `in.example.com`. Don't use a domain that already has
  mailboxes: receiving mail for Tenzi would replace them. If a hosting service runs Tenzi for you, it gives you the
  inbound address, and you can skip to [Turn it on](#turn-it-on) and
  [Forward your support address](#forward-your-support-address).

## Turn it on

1. Open **Settings** > **Email tickets**.
2. Turn on **Turn email into tickets**.
3. Enter the **Inbound address**, such as `support@in.example.com`, and select **Save**.
4. Under **Deliver messages to Tenzi**, select **Make a secret** and copy it. It's shown once.

## Deliver messages to Tenzi

Choose one of these ways. Whichever you use, addresses with a `+`, such as
`support+t42-0c8e…@in.example.com`, must arrive too. Tenzi uses them to put each reply on the right ticket.

### Cloudflare Email Routing, with Tenzi on Cloudflare

1. In the Cloudflare dashboard, open the zone and turn on **Email Routing** for the subdomain.
2. In the Email Routing settings, turn on **subaddressing**.
3. Add a routing rule for the inbound address. Choose **Send to a Worker** and select your Tenzi Worker.

This way doesn't use the secret. Email Routing can't be asked to deliver a message again later, so when Tenzi can't
take a message at once, it tries again a few seconds later, then keeps the message and tries every hour for up to a
week. Only a message Tenzi can never take, such as one over 25 MB or one it can't read, is refused, and the sender gets
an error.

### Cloudflare Email Routing, with Tenzi anywhere

Do the same, but send the messages to a small Worker of your own that passes them on. Add the secret to it as
`TENZI_SECRET`:

```js
export default {
  async email(message, env) {
    const response = await fetch('https://tickets.example.com/api/email/inbound', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.TENZI_SECRET}`,
        'content-type': 'message/rfc822',
        'x-envelope-to': message.to,
        'x-envelope-from': message.from,
      },
      body: message.raw,
    })
    if (!response.ok) throw new Error(`Tenzi answered ${response.status}`)
  },
}
```

### A mail service

Mailgun, SendGrid, Postmark and similar services can post each message to an address. Give them the address shown in
Settings with the secret in it:

```text
https://tenzi:<secret>@tickets.example.com/api/email/inbound
```

Ask the service for the **full** or **raw** message:

| Service  | What to do                                                                              |
| -------- | --------------------------------------------------------------------------------------- |
| Mailgun  | Create a route that forwards to the address, and add `?mime` at its end                 |
| SendGrid | In Inbound Parse, turn on **POST the raw, full MIME message**                           |
| Postmark | In the inbound stream's settings, turn on **Include raw email content in JSON payload** |

### Your own mail server

Pipe each message to `curl`. With Postfix, set `recipient_delimiter = +` and add this script as an alias
(`support: "|/usr/local/bin/to-tenzi"`):

```bash
#!/bin/sh
curl --fail --silent --show-error --data-binary @- \
  -H "Authorization: Bearer $(cat /etc/tenzi-secret)" \
  -H 'Content-Type: message/rfc822' \
  https://tickets.example.com/api/email/inbound || exit 75
```

Exit code 75 tells Postfix to try again later.

## Forward your support address

Set up forwarding from your support address to the inbound address in your mail provider's settings.

Gmail and Google Workspace first send a confirmation to the inbound address. Open **Settings** > **Email tickets**: its
text appears under **Confirm forwarding**. Copy the code or the link from it. Only use a confirmation you asked for.

Then send a message to your support address from another address, and check that it opens a ticket.

## What your team sees

A message opens a private ticket. The subject becomes the title. The ticket shows the sender's address under
**Reporter**, to the team only.

Anything you write with **Reply** is emailed to the customer, with its files. Internal notes never are, and neither
are replies an [automation](/admin/automations) adds: Tenzi never emails a customer by itself. The comment box says so
before you send: **emailed to jane@example.com**. If an answer can't be sent, you get a notification.

**Sender not verified** means the address may not be the sender's own. A sender counts as verified only when the
service that received the message added an `Authentication-Results` header saying DMARC passed, and the address
answers go to is the message's From. So the label also appears when the message came through a contact form or a
mailing list, and on every message if your service doesn't add that header. Don't share anything private before you've
checked who you're talking to.

## Who the customer is

- Each address becomes a guest with the name from its first message. They don't need an account.
- That's also true when someone has an account with the same email address: the ticket doesn't appear in their account,
  because signing up doesn't prove that the address is theirs. They read your answers by email.
- A message from a teammate's address also comes from a guest. Anyone can fake a sender, so Tenzi never treats an email as
  written by your team.

## Block a sender

1. Open **Settings** > **Email tickets**.
2. Under **Blocked senders**, add the address, one per line. To block everyone at a domain, add `@example.com`.
3. Select **Save**.

Their messages are ignored from then on. Tickets they already opened stay.

## What Tenzi ignores

**Recent messages** shows the last 20 messages and what happened to each one.

| Shown as                       | Why                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| **Ignored: automatic message** | An out-of-office reply, a bounce or a newsletter                                   |
| **Ignored: sent by Tenzi**     | One of Tenzi's own messages came back                                              |
| **Ignored: marked as spam**    | The service that received it marked it as spam                                     |
| **Ignored: blocked sender**    | The sender is under **Blocked senders**                                            |
| **Ignored: too many messages** | More than 10 new tickets in an hour, or 30 replies in 10 minutes, from one address |
| **Ignored: no sender**         | The message has no usable sender                                                   |

Tenzi doesn't filter spam itself. Use a mail service that does.

## Limits

- A message can be up to 25 MB, with up to 10 files. Small images inside a message, such as logos in signatures, are left
  out.
- A text over 10,000 characters is cut, and the whole text is added as `message.txt`.
- The conversation quoted under a reply is removed. A forwarded message that opens a ticket keeps everything.
- Files over 3 MB in total go to the customer as links that work for 30 days.
- People in Cc don't get your answers.
- Through the address in **Deliver messages to Tenzi**, Tenzi handles at most 300 messages in 10 minutes and asks the
  mail service to try again later.
- Only tickets opened by email are answered by email. People with an account get
  [notification emails](/use/notifications#email-copies) for other tickets.

## Send a message yourself

`POST /api/email/inbound` takes a message as it is (`Content-Type: message/rfc822`) and answers with what happened:

```json
{ "outcome": "ticket", "ticketId": 42 }
```

Put the address it was sent to in `X-Envelope-To` and the envelope sender in `X-Envelope-From`, if you have them.

| Status | Meaning                                                                               |
| ------ | ------------------------------------------------------------------------------------- |
| `200`  | Handled. This includes ignored messages, and `duplicate` for one that already arrived |
| `401`  | The secret is missing or wrong                                                        |
| `404`  | Email tickets are off, or there's no secret yet                                       |
| `413`  | The message is over 25 MB                                                             |
| `429`  | Too many messages. Try again after `Retry-After` seconds                              |
| `503`  | The same message is still being received. Try again after `Retry-After` seconds       |

## What's next

- [Answer tickets](/use/tickets)
- [Set up email](/admin/email)
- [Add chat to your website](/admin/website-chat)
