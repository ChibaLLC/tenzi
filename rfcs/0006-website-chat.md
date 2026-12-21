# RFC 0006: A chat bubble for your own site

|        |                                                                                          |
| ------ | ---------------------------------------------------------------------------------------- |
| Status | Implemented                                                                              |
| Date   | 2026-12-21                                                                               |
| Scope  | A script a team adds to its own website that opens Tenzi's support chat for the visitors |

## Problem

Visitors can chat with support without an account, but only on Tenzi's own pages. A team wants the same chat on its
website: paste one line, and conversations arrive in **Chats** as they do today.

## Decisions

| Question                  | Decision                                                                                                                                                       | Why                                                                                                                                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How the chat is shown     | An `<iframe>` of a Tenzi page (`/embed/chat`), opened by a button the script draws in a shadow root                                                            | The website can't read the conversation and its styles can't break it. The page reuses the chat Tenzi already has.                                                                                        |
| Who may show it           | An admin turns it on and lists the sites. The list becomes the page's `frame-ancestors`                                                                        | The browser enforces it, so another site can't frame the chat and trick people.                                                                                                                           |
| Who the visitor is        | A guest account, held by a signed **visitor token** the iframe keeps in its own storage and sends in a header                                                  | Browsers block or partition third-party cookies, and a `SameSite=None` session cookie would weaken every other page. Storage inside an iframe is separate for each website, so nobody is followed around. |
| What the token can do     | Chats, their files and realtime, for guests only. Every other route answers 404                                                                                | A leaked token is worth one anonymous conversation.                                                                                                                                                       |
| Cookies inside the iframe | Ignored and never set                                                                                                                                          | On a subdomain of the same site the browser does send them: a teammate signed in to Tenzi would otherwise appear as themselves in the bubble.                                                             |
| Bots and floods           | The same checks as today: bot protection on the first message, limits per guest and per network address                                                        | Nothing new to configure.                                                                                                                                                                                 |
| CORS                      | One endpoint only, `/embed/config` (colour, label, position), and only for listed sites. The chat's own calls are same-origin, inside the iframe               | No cross-origin access to the API.                                                                                                                                                                        |
| Load on the website       | One small file with no dependencies. The iframe loads when someone opens the chat, or after the page has loaded if they chatted before, to show unread replies | A bubble shouldn't slow a site down.                                                                                                                                                                      |
| Where settings are kept   | The existing `settings` table                                                                                                                                  | No migration.                                                                                                                                                                                             |

## How it fits together

1. The website loads `https://tickets.example.com/chat-widget.js`.
2. The script asks `/embed/config`. A site that isn't listed gets `403`, a line in the browser console, and no button.
3. Opening the button adds the iframe. The page inside tells the script when it's ready, how many replies are unread,
   and when to close, with `postMessage`. Those messages carry no conversation content.
4. The first message creates the guest. The answer carries the visitor token in the `x-tenzi-visitor` header.

## Limits of this version

- Visitors are anonymous. A site can't yet tell Tenzi which signed-in customer is chatting.
- A visitor who clears their browser's data, or whose browser clears it for them, starts a new conversation.
- A reply to someone who left the website waits there until they come back. Tenzi doesn't ask for an address.
