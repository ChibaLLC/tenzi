import { describe, expect, it } from 'vitest'
import { parseAddress, parseMail } from '../server/utils/email-tickets/mime'
import {
  addressesToForget,
  claimTaken,
  emailAuthor,
  emailCopies,
  emailsComment,
  fromOwnAddress,
  isAutomatic,
  isBlockedSender,
  isTemporaryFailure,
  routingStep,
  sendThenLog,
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
import { normaliseInboundAddress, parseBlockedSenders } from '../shared/utils/email-tickets'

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
  })

  describe('verifies a sender only on the receiving server’s word', () => {
    const passed = 'Authentication-Results: mx.in.example.com; dmarc=pass header.from=example.com'
    const received = 'Received: from mail.example.com by mx.in.example.com'

    it('trusts a DMARC pass the receiving server added above its Received header', async () => {
      expect(senderUnverified(await mail(passed, received, from, '', ''))).toBe(false)
      expect(senderUnverified(await mail('Authentication-Results: mx; dmarc=fail', received, from, '', ''))).toBe(true)
    })

    it('doesn’t trust a result the sender could have written', async () => {
      // Below the receiving server's Received header: it was in the message when it arrived.
      expect(senderUnverified(await mail(received, passed, from, '', ''))).toBe(true)
      // No Received header at all: nobody can say who wrote it.
      expect(senderUnverified(await mail(passed, from, '', ''))).toBe(true)
    })

    it('flags a missing or failed check', async () => {
      expect(senderUnverified(await mail(received, from, '', ''))).toBe(true)
      const none = 'Authentication-Results: mx; spf=fail; dkim=none; dmarc=none'
      expect(senderUnverified(await mail(none, received, from, '', ''))).toBe(true)
      const mixed = 'Authentication-Results: mx; dmarc=fail'
      expect(senderUnverified(await mail(passed, mixed, received, from, '', ''))).toBe(true)
    })

    it('flags a Reply-To at the same domain as a passing From', async () => {
      const forged = await mail(
        'Authentication-Results: mx; dmarc=pass header.from=gmail.com',
        received,
        'From: Eve <eve@gmail.com>',
        'Reply-To: Victim <victim@gmail.com>',
        '',
        '',
      )
      expect(senderOf(forged)?.address).toBe('victim@gmail.com')
      expect(senderUnverified(forged)).toBe(true)
    })
  })

  it('knows its own mail by the sender, not by a From a Google Group or form rewrote', async () => {
    const group = await mail(
      "From: 'Ann' via Support <support@example.com>",
      'X-Original-From: Ann <ann@customer.example>',
      '',
      '',
    )
    const own = ['support@in.example.com', 'support@example.com']
    expect(fromOwnAddress(senderOf(group)!, own)).toBe(false)
    expect(fromOwnAddress((await mail('From: support@example.com', '', '')).from!, own)).toBe(true)
    expect(fromOwnAddress({ name: '', address: 'support+t1-x@in.example.com' }, own)).toBe(true)
    expect(fromOwnAddress({ name: '', address: 'ann@customer.example' }, [null, undefined])).toBe(false)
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

describe('who a message speaks as', () => {
  it('never as a teammate, even when the reporter joined the team', () => {
    expect(emailAuthor({ reporter: { internal: true }, isContact: true })).toBe('guest')
    expect(emailAuthor({ reporter: { internal: false }, isContact: true })).toBe('reporter')
  })

  it('as the reporter only from the address the ticket was opened from', () => {
    expect(emailAuthor({ reporter: { internal: false }, isContact: false })).toBe('guest')
    expect(emailAuthor({ reporter: null, isContact: true })).toBe('guest')
  })

  it('erases only the addresses the deleted account owns, never by its unverified email', () => {
    expect(addressesToForget([], { email: 'victim@example.com' })).toEqual([])
    expect(addressesToForget([{ address: 'a@example.com' }, { address: 'a@example.com' }], { email: null })).toEqual([
      'a@example.com',
    ])
  })
})

describe('blocked senders', () => {
  it('reads addresses and domains, and says what isn’t either', () => {
    expect(parseBlockedSenders(' Spam@Example.com,\n@Bad.example ; spam@example.com x@ ')).toEqual({
      entries: ['spam@example.com', '@bad.example'],
      invalid: ['x@'],
    })
    expect(parseBlockedSenders('a+b@example.com').invalid).toEqual(['a+b@example.com'])
  })

  it('matches an address, or anyone at a domain', () => {
    const blocked = ['spam@example.com', '@bad.example']
    expect(isBlockedSender('spam+x@example.com', blocked)).toBe(true)
    expect(isBlockedSender('anyone@bad.example', blocked)).toBe(true)
    expect(isBlockedSender('ann@example.com', blocked)).toBe(false)
    expect(isBlockedSender('ann@notbad.example', blocked)).toBe(false)
  })
})

describe('replies by email', () => {
  it('sends a person’s public reply, never a note, an outsider’s comment or an automation’s reply', () => {
    expect(emailsComment({ internal: false, teamAuthor: true, automated: false })).toBe(true)
    expect(emailsComment({ internal: true, teamAuthor: true, automated: false })).toBe(false)
    expect(emailsComment({ internal: false, teamAuthor: false, automated: false })).toBe(false)
    expect(emailsComment({ internal: false, teamAuthor: true, automated: true })).toBe(false)
  })

  it('doesn’t email the reporter about a reply they got by email, mentioned or not', () => {
    expect(emailCopies(['rep', 'other'], 'rep', true)).toEqual({ copied: ['other'], uncopied: ['rep'] })
    expect(emailCopies(['rep', 'other'], 'rep', false)).toEqual({ copied: ['rep', 'other'], uncopied: [] })
  })

  it('counts a reply that went out as sent, even when logging it fails', async () => {
    const calls: string[] = []
    const ok = await sendThenLog({
      send: async () => 'id',
      sent: async () => {
        throw new Error('database busy')
      },
      failed: async () => calls.push('failed'),
      unlogged: () => calls.push('unlogged'),
    })
    expect(ok).toBe(true)
    expect(calls).toEqual(['unlogged'])

    const notSent = await sendThenLog({
      send: async () => {
        throw new Error('refused')
      },
      sent: async () => calls.push('sent'),
      failed: async () => calls.push('failed'),
      unlogged: () => calls.push('unlogged'),
    })
    expect(notSent).toBe(false)
    expect(calls).toEqual(['unlogged', 'failed'])
  })
})

describe('delivery', () => {
  it('asks for a message still being read to be delivered again, instead of calling it a duplicate', () => {
    expect(claimTaken('receiving')).toBe('retry-later')
    expect(claimTaken('ticket')).toBe('duplicate')
    expect(claimTaken('limited')).toBe('duplicate')
  })

  it('tells passing failures from permanent ones', () => {
    for (const status of [undefined, 408, 429, 500, 503]) expect(isTemporaryFailure(status)).toBe(true)
    for (const status of [400, 404, 413, 422]) expect(isTemporaryFailure(status)).toBe(false)
  })

  it('retries, then keeps, a message from Email Routing; refuses only one that can never be received', () => {
    expect(routingStep(null, 0)).toBe('done')
    expect(routingStep(429, 0)).toBe('retry')
    expect(routingStep(503, 1)).toBe('retry')
    expect(routingStep(500, 2)).toBe('hold')
    expect(routingStep(422, 0)).toBe('reject')
    expect(routingStep(413, 2)).toBe('reject')
  })
})
