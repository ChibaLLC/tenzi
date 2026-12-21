import { describe, expect, it } from 'vitest'
import { parseAddress, parseMail } from '../server/utils/email-tickets/mime'
import {
  isAutomatic,
  isForwardingConfirmation,
  isMarkedSpam,
  recipients,
  REPLY_TAG,
  senderName,
  senderOf,
  senderUnverified,
  withoutTag,
} from '../server/utils/email-tickets/rules'
import { htmlToText, replyLines, stripQuoted, ticketTitleFrom } from '../server/utils/email-tickets/text'
import { normaliseInboundAddress } from '../shared/utils/email-tickets'

const mail = (...lines: string[]) => parseMail(new TextEncoder().encode(lines.join('\r\n')))
const from = 'From: Jane <jane@example.com>'

describe('reading a message', () => {
  it('reads a plain message', async () => {
    const m = await mail(
      from,
      'Subject: Printer',
      ' on fire',
      'Message-ID: <a@x>',
      'References: <1@x> <2@x>',
      'In-Reply-To: <2@x>',
      '',
      'Help',
      'me',
    )
    expect(m.from).toEqual({ name: 'Jane', address: 'jane@example.com' })
    expect(m.subject).toBe('Printer on fire')
    expect(m.messageId).toBe('<a@x>')
    expect(m.references).toEqual(['<2@x>', '<1@x>'])
    expect(m.text).toBe('Help\nme')
  })

  it('reads nested parts, files, encodings and character sets', async () => {
    const m = await mail(
      from,
      'Content-Type: multipart/mixed; boundary="out"',
      '',
      'preamble',
      '--out',
      'Content-Type: multipart/alternative; boundary=in',
      '',
      '--in',
      'Content-Type: text/plain; charset=iso-8859-1',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Caf=E9 a long=',
      ' line',
      '--in',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      btoa('<p>Hi</p>'),
      '--in--',
      '--out',
      "Content-Type: application/pdf; name*=utf-8''b%C3%A9ta.pdf",
      'Content-Disposition: attachment',
      'Content-Transfer-Encoding: base64',
      '',
      btoa('PDF\u0000\u00ff'),
      '--out',
      'Content-Type: image/png; name=logo.png',
      'Content-ID: <logo>',
      'Content-Disposition: inline',
      '',
      'x',
      '--out--',
      'epilogue',
    )
    expect(m.text).toBe('Café a long line')
    expect(m.html).toBe('<p>Hi</p>')
    expect(m.files.map((f) => [f.name, f.contentType, f.inline])).toEqual([
      ['béta.pdf', 'application/pdf', false],
      ['logo.png', 'image/png', true],
    ])
    expect([...m.files[0]!.bytes]).toEqual([80, 68, 70, 0, 255])
  })

  it('decodes the subject, also when a character is split over two words', async () => {
    const m = await mail(from, 'Subject: =?UTF-8?Q?Caf=C3?= =?UTF-8?Q?=A9_bar?= ok', '', '')
    expect(m.subject).toBe('Café bar ok')
  })

  it('reads addresses in every usual form', async () => {
    expect(parseAddress('"Doe, Jane" <Jane@Example.com>')).toEqual({ name: 'Doe, Jane', address: 'jane@example.com' })
    expect(parseAddress('jane@example.com (Jane)')).toEqual({ name: 'Jane', address: 'jane@example.com' })
    expect(parseAddress('a@example.com, b@example.com')?.address).toBe('a@example.com')
    expect(parseAddress('Jane')).toBeNull()
    // Nothing after a line break ends up in the address.
    expect(parseAddress('<jane@example.com\r\nBcc: x>')?.address).toBe('jane@example.com')
  })

  it('joins a file name split over several parameters', async () => {
    const m = await mail(
      from,
      'Content-Type: application/pdf',
      `Content-Disposition: attachment; filename*0*=utf-8''a%20; filename*1="b;c.txt"`,
      '',
      'x',
    )
    expect(m.files[0]!.name).toBe('a b;c.txt')
  })

  it('keeps a forwarded message as a file, apart from the text', async () => {
    const m = await mail(
      from,
      'Content-Type: multipart/mixed; boundary=a',
      '',
      '--a',
      '',
      'See this.',
      '--a',
      'Content-Type: message/rfc822',
      '',
      'From: other@example.com',
      '',
      'Secret',
      '--a--',
    )
    expect(m.text).toBe('See this.')
    expect(m.from?.address).toBe('jane@example.com')
    expect(m.files.map((f) => f.name)).toEqual(['message.eml'])
  })

  it('reads a message with only HTML', async () => {
    const m = await mail(from, 'Content-Type: text/html', '', '<p>Hi</p>')
    expect(m.text || htmlToText(m.html)).toBe('Hi')
  })

  it('survives malformed and hostile messages quickly', async () => {
    expect((await mail('nonsense')).from).toBeNull()
    expect((await parseMail(new Uint8Array(0))).text).toBe('')
    const start = Date.now()
    const bytes = (text: string) => new TextEncoder().encode(text)
    const many = `Content-Type: multipart/mixed; boundary=a\r\n\r\n${'--a\r\n\r\nx\r\n'.repeat(100_000)}`
    await expect(parseMail(bytes(many))).rejects.toThrow()
    const nested = Array.from({ length: 50 }, (_, i) => `Content-Type: multipart/mixed; boundary=b${i}\n\n--b${i}\n`)
    await expect(parseMail(bytes(nested.join('')))).rejects.toThrow()
    await expect(mail(`Subject: ${'x'.repeat(600_000)}`, '', '')).rejects.toThrow()
    for (const noise of ['=?a?Q?', '=?a?B?=?=', '<', '"', '(', 'a@b,', ':;', '\\', '@'])
      await mail(`From: ${noise.repeat(Math.floor(400_000 / noise.length))}`, '', '')
    await mail(from, `Content-Type: text/plain; ${'a*0*='.repeat(60_000)}`, '', '')
    htmlToText('<'.repeat(500_000))
    htmlToText('<style>'.repeat(100_000))
    stripQuoted('> '.repeat(200_000))
    replyLines('['.repeat(20_000) + '**'.repeat(20_000))
    // Anything worse than linear would take minutes; the margin is for a busy machine.
    expect(Date.now() - start).toBeLessThan(15_000)
  }, 60_000)
})

describe('what is handled', () => {
  it('leaves out automatic mail, but not a customer behind a Google Group', async () => {
    expect(isAutomatic(await mail(from, 'Auto-Submitted: auto-replied', '', ''))).toBe(true)
    expect(isAutomatic(await mail(from, 'Auto-Submitted: no', '', ''))).toBe(false)
    expect(isAutomatic(await mail(from, 'Precedence: bulk', '', ''))).toBe(true)
    expect(
      isAutomatic(
        await mail(from, 'Precedence: list', 'List-ID: <support.example.com>', 'List-Unsubscribe: <x>', '', ''),
      ),
    ).toBe(false)
    expect(isAutomatic(await mail('From: MAILER-DAEMON@example.com', '', ''))).toBe(true)
    expect(isAutomatic(await mail(from, '', ''), '')).toBe(true)
    expect(isAutomatic(await mail(from, '', ''), null)).toBe(false)
  })

  it('takes one address as the sender, so nobody receives an answer meant for someone else', async () => {
    const form = await mail('From: Website <web@example.com>', 'Reply-To: Ann <ann@customer.example>', '', '')
    expect(senderOf(form)?.address).toBe('ann@customer.example')
    expect(senderUnverified(form)).toBe(true)
    expect(senderUnverified(await mail(from, '', ''))).toBe(false)
    expect(senderUnverified(await mail('Authentication-Results: mx; dmarc=fail', from, '', ''))).toBe(true)
    // A result further down may be the sender's own.
    expect(
      senderUnverified(
        await mail('Authentication-Results: mx; dmarc=pass', 'Authentication-Results: x; dmarc=fail', from, '', ''),
      ),
    ).toBe(false)
  })

  it('recognises spam marks and forwarding confirmations', async () => {
    expect(isMarkedSpam(await mail(from, 'X-Spam-Flag: YES', '', ''))).toBe(true)
    expect(isMarkedSpam(await mail(from, 'X-Spam-Status: No, score=1', '', ''))).toBe(false)
    expect(isForwardingConfirmation(await mail('From: Gmail Team <forwarding-noreply@google.com>', '', ''))).toBe(true)
    expect(isForwardingConfirmation(await mail(from, 'Subject: confirm forwarding code', '', ''))).toBe(false)
  })

  it('finds the addresses a message went to', async () => {
    const m = await mail(from, 'To: "S" <Support+T1-x@in.example.com>, b@example.com', '', '')
    expect(recipients(m, '<env@in.example.com>')).toEqual([
      'env@in.example.com',
      'support+t1-x@in.example.com',
      'b@example.com',
    ])
    expect(withoutTag('Support+t1-x@in.example.com')).toBe('support@in.example.com')
    expect('support+t42-0123456789abcdef0123@in.example.com').toMatch(REPLY_TAG)
    expect(normaliseInboundAddress(' Support@In.Example.com ')).toBe('support@in.example.com')
    expect(normaliseInboundAddress('a+b@example.com')).toBeNull()
  })

  it('never shows an address as a name', async () => {
    expect(senderName('jane@example.com')).toBeNull()
    expect(senderName('  Jane \u202e Doe ')).toBe('Jane Doe')
  })
})

describe('the text', () => {
  it('turns HTML into text', async () => {
    expect(
      htmlToText(
        '<style>p{}</style><p>Hi&nbsp;<b>you</b> &amp; me</p><ul><li>One</li><li><a href="https://x.example/a">Two</a></li></ul>',
      ),
    ).toBe('Hi you & me\n\n- One\n- Two (https://x.example/a)')
    expect(htmlToText('Yes<br><br>Bye<blockquote>Old<br>text</blockquote>')).toBe('Yes\n\nBye\n\n> Old\n> text')
  })

  it('cuts the history under a reply', async () => {
    expect(
      stripQuoted(
        'Thanks!\n\nOn Tue, 1 Dec 2026 at 10:00, Support\n<support@example.com> wrote:\n\n> Hello\n> there\n',
      ),
    ).toBe('Thanks!')
    expect(stripQuoted('Danke\n\nAm 1. Dez. 2026 schrieb Support:\n> Hallo')).toBe('Danke')
    expect(
      stripQuoted(
        'Ok\n\n________________________________\nFrom: Support <s@example.com>\nSent: Tuesday\nTo: Jane\nSubject: Re: x\n\nHello',
      ),
    ).toBe('Ok')
    expect(stripQuoted('Sure\n-----Original Message-----\nHello')).toBe('Sure')
  })

  it('keeps answers written between the quotes, and never returns nothing', async () => {
    const inline = '> First?\nYes\n> Second?\nNo'
    expect(stripQuoted(inline)).toBe(inline)
    expect(stripQuoted('> Only a quote')).toBe('> Only a quote')
    expect(stripQuoted('These are the steps:\n1. Open it')).toBe('These are the steps:\n1. Open it')
  })

  it('makes a title from the subject', async () => {
    expect(ticketTitleFrom('Re: FWD: Aw: Broken')).toBe('Broken')
    expect(ticketTitleFrom('Re: ')).toBeNull()
    expect(ticketTitleFrom('x'.repeat(200))).toHaveLength(140)
  })

  it('escapes a reply before formatting it', async () => {
    expect(replyLines('<img src=x> **hi [a](https://x.example/?a=1&b=2)**\n`next`')).toEqual([
      [
        { text: '<img src=x> ' },
        { text: 'hi ', bold: true },
        { text: 'a', href: 'https://x.example/?a=1&b=2', bold: true },
      ],
      [{ text: 'next', code: true }],
    ])
    expect(replyLines('See https://x.example/a.')).toEqual([
      [{ text: 'See ' }, { text: 'https://x.example/a', href: 'https://x.example/a' }, { text: '.' }],
    ])
    expect(replyLines('[a](javascript:alert(1))')).toEqual([[{ text: '[a](javascript:alert(1))' }]])
  })
})
