# Add chat to your website

This page explains how to put Tenzi's support chat on your own website: a round button in the corner that opens the
chat. Messages arrive in **Chats**, like every other conversation.

## Before you begin

- You're an admin.
- You can edit your website's HTML, or your site builder lets you add a script to every page.
- Tenzi is served over `https`. Browsers don't show an `http` chat on an `https` website.

## Turn it on

1. Open **Settings** > **Website chat**.
2. Turn on **Show the chat on your website**.
3. Under **Websites**, enter each website's address on its own line, such as `https://www.example.com`. Use
   `https://*.example.com` for every subdomain; it doesn't cover `https://example.com` itself, so add that too.
4. Choose the **Position** and the **Appearance**.
5. Select **Save**.
6. Under **Add it to your website**, select **Copy**, and paste the line before `</body>` on every page:

   ```html
   <script async src="https://tickets.example.com/chat-widget.js"></script>
   ```

You only paste it once. Later changes to the position, the appearance or your
[accent colour](/admin/branding) reach your website within 5 minutes.

Only the websites you list can show the chat. Browsers refuse to show it anywhere else.

## What visitors see

The button uses your accent colour. It opens the chat in a panel, or on the whole screen on phones. Visitors don't
need an account: the first message creates a guest, as on your help page. When the team replies while the chat is
closed, the button shows how many replies are unread.

`Tab` reaches the button, `Enter` opens the chat, and `Escape` closes it.

Visitors are always guests in the website chat, even in a browser where someone is signed in to Tenzi.

## Open the chat from your own button

The script adds `TenziChat.open()` and `TenziChat.close()` to your page:

```html
<button onclick="TenziChat.open()">Talk to us</button>
```

## Spam and limits

The [limits on posting](/admin/bot-protection) apply here too. If you use bot protection, the check appears on a
visitor's first message. It uses Tenzi's hostname, so you don't need to add your website to the Turnstile or reCAPTCHA
widget.

## Privacy

- The chat sets no cookies. It keeps a token in the browser, separate for each website, so visitors find their
  conversation when they come back within 180 days.
- Browsers can clear that token sooner, for example when someone clears their history. They then start a new
  conversation.
- Your website can't read the conversation.

## If your website has a Content-Security-Policy

Allow Tenzi's address in these directives:

```text
script-src https://tickets.example.com;
connect-src https://tickets.example.com;
frame-src https://tickets.example.com;
```

## Troubleshooting

### The button doesn't appear

Open the browser's developer console on your website.

- **No chat on this page: add https://… under Settings > Website chat**: the address in the message isn't on the list,
  or the chat is off. Add it exactly as shown.
- A message about `Content-Security-Policy`: see
  [the section above](#if-your-website-has-a-content-security-policy).
- Nothing at all: the script isn't on the page, or an ad blocker stops it.

After you change the settings, it can take up to 5 minutes to show.

### The panel opens but stays empty

A reverse proxy in front of Tenzi adds an `X-Frame-Options` header, or its own `frame-ancestors`. Remove it for
`/embed/chat`; Tenzi sends the right rule itself.

## What's next

- [Answer chats](/use/support-inbox)
- [Protect forms from bots](/admin/bot-protection)
- [Turn email into tickets](/admin/email-tickets)
- [Brand your site](/admin/branding)
