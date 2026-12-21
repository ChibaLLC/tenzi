import assert from 'node:assert/strict'
import { test } from 'vitest'
import { contentSecurityPolicy } from '../shared/utils/csp.ts'
import { normaliseSite, siteAllowed, visitorMayCall, websiteChatSnippet } from '../shared/utils/website-chat.ts'

test('reads sites the way people type them', () => {
  assert.equal(normaliseSite('example.com'), 'https://example.com')
  assert.equal(normaliseSite(' https://www.Example.com/pricing?x=1 '), 'https://www.example.com')
  assert.equal(normaliseSite('http://localhost:3000'), 'http://localhost:3000')
  assert.equal(normaliseSite('*.example.com'), 'https://*.example.com')
  assert.equal(normaliseSite('https://*.example.com:8443/'), 'https://*.example.com:8443')
})

test('refuses anything that isn’t one website, or could change the policy it ends up in', () => {
  for (const value of [
    '',
    '*',
    'https://*',
    '*.com',
    'javascript:alert(1)',
    'ftp://example.com',
    'https://a.example.com https://b.example.com',
    "https://example.com;script-src 'unsafe-inline'",
    'https://user:secret@example.com',
    'https://a.*.example.com',
  ])
    assert.equal(normaliseSite(value), null, value)
})

test('allows listed sites only', () => {
  const sites = ['https://example.com', 'https://*.shop.example']
  assert.equal(siteAllowed(sites, 'https://example.com'), true)
  assert.equal(siteAllowed(sites, 'https://eu.shop.example'), true)
  for (const origin of [
    null,
    'null',
    'http://example.com',
    'https://www.example.com',
    'https://example.com.evil.test',
    'https://shop.example',
    'https://evilshop.example',
    'http://eu.shop.example',
  ])
    assert.equal(siteAllowed(sites, origin), false, String(origin))
})

test('the visitor token opens chats and nothing else', () => {
  for (const path of ['/api/conversations', '/api/conversations/4/messages', '/api/files/9/link', '/api/public/site'])
    assert.equal(visitorMayCall(path), true, path)
  for (const path of [
    '/api/tickets',
    '/api/account',
    '/api/conversations/stats',
    '/api/conversations/4/take',
    '/api/conversations/4/ticket',
    '/api/auth/register',
    '/',
  ])
    assert.equal(visitorMayCall(path), false, path)
})

test('only the chat page may be framed by other sites', () => {
  assert.match(contentSecurityPolicy({ scriptHashes: [] }), /frame-ancestors 'self'$/)
  assert.match(
    contentSecurityPolicy({ scriptHashes: [], frameAncestors: ['https://*.shop.example'] }),
    /frame-ancestors 'self' https:\/\/\*\.shop\.example$/,
  )
})

test('the snippet follows the base path', () => {
  assert.equal(
    websiteChatSnippet('https://example.com/acme/'),
    '<script async src="https://example.com/acme/chat-widget.js"></script>',
  )
})
