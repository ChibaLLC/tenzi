# Write in the knowledge base

This page covers the **Knowledge base**: articles your team writes together, and the help centre you make from some of
them for people outside the team.

## Before you begin

- You're on the team. Viewers can read every article; admins and members can write, move, publish and delete them.

## Write an article

1. Open **Knowledge base** in the sidebar.
2. Select **New article** (the plus beside the search box).
3. Type a title, press `Enter`, and write.

Tenzi saves a second after you stop typing. The top of the article says **Saved**.

| To…                                                           | Do this                                                                                                      |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Add a heading, list, task list, table, quote, code or divider | Type `/` at the start of a line and choose one                                                               |
| Add an image or a file                                        | Paste it, drop it on the text, or type `/` and choose **Image or file**. Up to 32 MB each                    |
| Format text                                                   | Select it, then choose bold, italic, strikethrough, code or link. Markdown works too: `**bold**`, `# `, `- ` |
| Mention a teammate                                            | Type `@` and choose them. They get a notification                                                            |
| Move a block                                                  | Drag the handle beside it                                                                                    |

### Tables

A new table has two columns and a header row. Press `Tab` to go to the next cell; in the last one, it adds a row.

To add or remove rows and columns, type `/` in a cell and choose what you need. The bar above the table does the same.
A cell holds one line of text, and cells can't be merged.

### Task lists

Tick a task by selecting its box, or press `Ctrl` + `Enter` (`⌘` + `Enter` on a Mac) while you write it. Press `Tab` to
put a task under the one above, and `Shift` + `Tab` to bring it back. In the help centre, readers see the ticks but can't
change them.

### Text the editor can't show

The editor can't show HTML, numbered lists with tasks, code inside a numbered list, or headings smaller than the fourth
level. Opening an article never changes it: when the editor would write any part of it differently, it opens as plain
Markdown, and you edit it as text. HTML isn't shown in the help centre either.

## Arrange articles

Any article can hold others. Drag an article onto another one to put it inside, or between two to change the order.
Without a mouse, open the article's menu in the list: **Move up** and **Move down** change the order, and **Move…** puts
the article inside another one, or at the top level. Articles can be 8 levels deep.

To delete an article, open its menu and select **Delete…**. The articles inside it and their files are deleted too, and
you can't bring them back. A picture or file that another article still shows stays, with that article.

## Publish an article

New articles are drafts: only the team sees them.

1. Open the article and select **Publish**.
2. Confirm. Anyone can now read it in the help centre, without an account.

What you write afterwards stays with the team until you select **Publish changes**. To take the article out of the help
centre, open its menu and select **Unpublish**. The same menu has **View in the help centre** and **Copy public link**.

Each article is published by itself. If one is published inside an article that isn't, it appears one level up, and
nothing shows that the other one exists. A picture or file of an article is public only while a published text uses it,
the article's own or another's. Mentions stay in the published text as `@name`, so remove the ones customers shouldn't
see.

## Where people find published articles

- The **Help centre** at `/help`, with a search box.
- The help page and, for signed-in customers, their **Home**.
- **Report an issue** and new support chats: up to three articles that match the title or subject appear while people
  type, so some find the answer before they send.
- Search (`Ctrl+K` or `Cmd+K`) for people with an account.

The help centre never shows who wrote an article.

## How AI uses articles

- If an admin has turned on [writing help](/admin/ai), **Draft a reply** and **Draft a note** on a ticket look for
  articles that fit. A draft for a customer only uses what you published; a note for the team can use every article.
  Clear titles with the words customers use make articles easier to find.
- An [AI assistant you connect](/integrate/mcp) can search and read articles, and write drafts if you let it. It can't
  publish, move or delete them: read its draft, then select **Publish** yourself. If you have the article open, its
  changes join yours as you write.

## Write together

Several people can write in the same article at once. Everyone sees the others' changes as they type, a cursor with the
name of who is writing, and at the top who else has the article open. Undo only undoes your own changes.

Your text is saved about a second after you stop typing. **Saved** at the top means the server has it.

If you lose your connection, keep writing: the top of the article says **Offline, not saved yet**. Leave the page open,
and your changes join the others when you're back.

Only admins and members can write. If your access changes while you're writing, the article stops you from going on.

### If your changes can't join

Sometimes Tenzi can't merge what you wrote, for example when an app puts HTML into the article while you're offline, or
when your network blocks WebSockets and a teammate saves first. It tells you, and you choose:

- **Keep mine as a separate article** saves your text as a new article beside the first one.
- **Use their version** drops your last changes.

## Limits

| Limit                | Value              |
| -------------------- | ------------------ |
| Length of an article | 200,000 characters |
| Length of a title    | 200 characters     |
| Levels               | 8                  |

There's no history of earlier versions.

## What's next

- [See who may do what](/reference/roles)
- [Add chat to your website](/admin/website-chat)
- [Connect an AI assistant](/integrate/mcp)
- [Export your data](/admin/export-data)
