# RFC 0011: Writing articles together

|        |                                                           |
| ------ | --------------------------------------------------------- |
| Status | Implemented                                               |
| Date   | 2026-12-21                                                |
| Scope  | Several people in the same knowledge base article at once |

## Problem

Two people who opened the same article had to choose whose version to keep. Teams write articles together, so both
should be able to type, see each other, and lose nothing.

## Decisions

| Question                     | Decision                                                                                | Why                                                                                                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Merging                      | Yjs, with TipTap's own collaboration extension                                          | It is what the editor is made for, and most of it comes with Nuxt UI already                                                                                                |
| Between browsers             | Through Tenzi's server, not from browser to browser (WebRTC)                            | WebRTC needs a relay server, shows people each other's IP addresses, and leaves nobody to check who may write                                                               |
| Connection                   | A route of its own, `/_realtime/article`                                                | `/_realtime/ws` is open to guests, and only listens. This one is for people who can write, takes binary messages, and has limits. One rule for each is easier to keep right |
| What is stored               | Markdown in `articles`, as before. The shared document is next to it, in `article_live` | Search, export, publishing and the API don't change                                                                                                                         |
| Who turns one into the other | The server                                                                              | One place opens a text as a shared document, so two people never add it twice. Browsers can't store something else than what everybody sees                                 |
| Text the editor can't hold   | Shared too, as plain Markdown                                                           | The same rules everywhere                                                                                                                                                   |
| No WebSocket                 | The article saves by itself, as before, and asks when someone else saved first          | Some proxies block WebSockets                                                                                                                                               |
| Cursors                      | One quiet colour, with the name beside it                                               | The name tells who. Colour means status in Tenzi                                                                                                                            |

## How it works

One server has an article open: the only process on Node, the Durable Object on Cloudflare. It keeps a "room" for the
article while somebody is in it.

1. A browser connects. The server says which history of the document it has (`epoch`) and up to where. Both send what the
   other lacks.
2. Changes go to the server, which passes them on. About a second later it writes the Markdown, the next `revision` and
   the document in one step, and tells each browser which of its changes are stored.
3. A browser keeps what isn't stored yet and sends it again after connecting again. So nothing depends on the memory of
   the server: it can restart, or be put to sleep by Cloudflare, at any moment.

**Changes from elsewhere**, such as the API, an older tab or the previous release, change `revision` without the
document. The server sees that before it writes. It applies the difference between the two stored texts to the shared
document, so both changes stay. When the document can't hold the new text (HTML in it), it starts a new `epoch`: a
browser with unsaved changes asks the person, and if nobody is there, they go into an article of their own.

**Access** is checked when connecting, and again for everyone in the article at most every five seconds while something
happens, before anything is passed on: the role, a suspension, and the session or app sign-in. Tickets made with an API
token aren't enough, because such a token may not be allowed to write. The server puts the name on each cursor.

**Limits**: 2 MB for a message, 200 messages at once and 60 a second, 200,000 characters for an article. Text that
would take the server long to read, such as thousands of marks that are never closed, is written as plain Markdown, so
one article can't make everyone wait. A document that nobody opened for a week, or that grew large, starts over from its
text.

**Tables** need every row to be as wide as the others, which isn't so after one person added a row and another a column
while apart. Only the server repairs that. If each browser did, each would add the missing cells.

## Data

One new table, `article_live`. The previous release ignores it, and its changes are taken in as changes from elsewhere.

## Limits of this version

- One Node process. Tenzi's realtime works that way already.
- Changes made offline are kept in the open page only. Closing it asks first.
- If one person adds a column in the middle while another, apart, fills in a new row, that row's cells count from the
  left, and may end up one column off.
- Viewers see changes when they are saved, not letter by letter.
- No history of earlier versions, and no comments in the text.
