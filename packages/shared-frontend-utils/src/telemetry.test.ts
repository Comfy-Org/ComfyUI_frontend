import { describe, expect, it, vi } from 'vitest'

import {
  isThirdPartyErrorNoise,
  redactInviteToken,
  redactSensitiveText,
  stripUrlQuery,
} from './telemetry'

const EXTENSION_ERROR = 'Invalid call to runtime.sendMessage(). Tab not found.'
const MESSAGING_ERROR =
  '[messaging] In this JS context, only one listener can be setup for queryMediaBinding'
const CLIPBOARD_EXTENSION_ERROR =
  "Failed to execute 'readText' on 'Clipboard': Document is not focused."

describe('isThirdPartyErrorNoise', () => {
  it.for([
    EXTENSION_ERROR,
    `Error: ${EXTENSION_ERROR}`,
    `Unhandled promise rejection: ${EXTENSION_ERROR}`,
    `Unhandled promise rejection: Error: ${EXTENSION_ERROR}`,
    `${EXTENSION_ERROR} extension context`,
    MESSAGING_ERROR,
    `Error: ${MESSAGING_ERROR}`,
    `Unhandled promise rejection: ${MESSAGING_ERROR}`,
    `Unhandled promise rejection: Error: ${MESSAGING_ERROR}`,
    CLIPBOARD_EXTENSION_ERROR,
    `NotAllowedError: ${CLIPBOARD_EXTENSION_ERROR}`,
    `Unhandled promise rejection: NotAllowedError: ${CLIPBOARD_EXTENSION_ERROR}`,
  ])('identifies the extension tab error in %s', (message) => {
    expect(isThirdPartyErrorNoise(message)).toBe(true)
  })

  it.for([
    'Invalid call to runtime.sendMessage(). Receiving end does not exist.',
    `Application failed: ${EXTENSION_ERROR}`,
    `Application failed: ${MESSAGING_ERROR}`,
    'Only one listener can be setup for the websocket channel',
    '[messaging] Receiving end does not exist',
    `Application failed: ${CLIPBOARD_EXTENSION_ERROR}`,
    "Failed to execute 'writeText' on 'Clipboard': Document is not focused.",
  ])('does not suppress %s', (message) => {
    expect(isThirdPartyErrorNoise(message)).toBe(false)
  })
})

describe('stripUrlQuery', () => {
  it.for([
    {
      url: 'https://billing.comfy.org/v1/checkout?promo=SPRING',
      expected: 'https://billing.comfy.org/v1/checkout',
    },
    {
      url: 'https://billing.comfy.org/v1/checkout#summary',
      expected: 'https://billing.comfy.org/v1/checkout',
    },
    {
      url: 'https://billing.comfy.org/v1/checkout',
      expected: 'https://billing.comfy.org/v1/checkout',
    },
  ])('keeps only the origin and path of $url', ({ url, expected }) => {
    expect(stripUrlQuery(url)).toBe(expected)
  })
})

describe('redactInviteToken', () => {
  it.for([
    { token: 'a plain', search: '?invite=abc' },
    { token: 'a fully encoded', search: '?invite=%61%62%63' },
    { token: 'a partially encoded', search: '?invite=ab%2Fcd' },
    { token: 'an encoded & and # in the', search: '?invite=a+b%26c%23d' },
  ])('hides $token token', ({ search }) => {
    expect(redactInviteToken(`https://a.example/${search}`)).toBe(
      'https://a.example/?invite=[redacted]',
    )
  })

  it.for([
    {
      neighbour: 'a parameter before it',
      url: 'https://a.example/?utm_source=google%20ads&invite=abc',
      expected: 'https://a.example/?utm_source=google%20ads&invite=[redacted]',
    },
    {
      neighbour: 'a parameter after it',
      url: 'https://a.example/?invite=abc&utm_source=google%20ads',
      expected: 'https://a.example/?invite=[redacted]&utm_source=google%20ads',
    },
    {
      neighbour: 'a fragment',
      url: 'https://a.example/?invite=abc#top%20row',
      expected: 'https://a.example/?invite=[redacted]#top%20row',
    },
    {
      neighbour: 'a parameter whose name ends in invite',
      url: 'https://a.example/?reinvite=ab%2Fcd&x=1',
      expected: 'https://a.example/?reinvite=ab%2Fcd&x=1',
    },
  ])('keeps $neighbour', ({ url, expected }) => {
    expect(redactInviteToken(url)).toBe(expected)
  })

  it.for([
    {
      depth: 'once',
      url: 'https://a.example/login?previousFullPath=%2F%3Finvite%3Dabc',
      expected:
        'https://a.example/login?previousFullPath=%2F%3Finvite%3D[redacted]',
    },
    {
      depth: 'twice',
      url: 'https://a.example/login?previousFullPath=%252F%253Finvite%253Dabc',
      expected:
        'https://a.example/login?previousFullPath=%252F%253Finvite%253D[redacted]',
    },
    {
      depth: 'three times',
      url: 'https://a.example/login?previousFullPath=%25252F%25253Finvite%25253Dabc',
      expected:
        'https://a.example/login?previousFullPath=%25252F%25253Finvite%25253D[redacted]',
    },
  ])('hides a token in a path encoded $depth', ({ url, expected }) => {
    expect(redactInviteToken(url)).toBe(expected)
  })

  it.for([
    {
      name: 'one encoded letter',
      url: 'https://a.example/?%69nvite=abc&x=1',
      expected: 'https://a.example/?%69nvite=[redacted]&x=1',
    },
    {
      name: 'every letter encoded in mixed case hex',
      url: 'https://a.example/?x=1&%69%6e%76%69%74%65=abc&%69%6E%76%69%74%65=abc',
      expected:
        'https://a.example/?x=1&%69%6e%76%69%74%65=[redacted]&%69%6E%76%69%74%65=[redacted]',
    },
    {
      name: 'an encoded letter in a path encoded once',
      url: 'https://a.example/login?previousFullPath=%2F%3F%2569nvite%3Dabc%26x%3D1',
      expected:
        'https://a.example/login?previousFullPath=%2F%3F%2569nvite%3D[redacted]%26x%3D1',
    },
    {
      name: 'an encoded letter in a path encoded twice',
      url: 'https://a.example/login?previousFullPath=%252F%253Finv%252569te%253Dabc%2526x%253D1',
      expected:
        'https://a.example/login?previousFullPath=%252F%253Finv%252569te%253D[redacted]%2526x%253D1',
    },
  ])('hides a token whose parameter name has $name', ({ url, expected }) => {
    expect(redactInviteToken(url)).toBe(expected)
  })

  it.for([
    { name: 'a capital letter', search: '?Invite=abc' },
    { name: 'an encoded capital letter', search: '?%49nvite=abc' },
    { name: 'an encoded prefix', search: '?%72e%69nvite=abc' },
    { name: 'a malformed escape', search: '?%6nvite=abc&%zz=%' },
  ])('keeps a parameter whose name has $name', ({ search }) => {
    expect(redactInviteToken(search)).toBe(search)
  })

  it.for([
    { run: 'nested delimiters', text: '%3F'.repeat(60_000) },
    { run: 'escape prefixes', text: `?${'%25'.repeat(60_000)}` },
    { run: 'one deep escape', text: `?%${'25'.repeat(60_000)}` },
    { run: 'name starts', text: '?%69nvit'.repeat(30_000) },
    {
      run: 'near-miss token ends',
      text: `%3Finvite%3D${'%252'.repeat(60_000)}`,
    },
  ])('scans a long run of $run in linear time', ({ text }) => {
    vi.useRealTimers()

    const started = performance.now()
    redactInviteToken(text)

    expect(performance.now() - started).toBeLessThan(250)
  })

  it('hides an encoded token between nested and outer neighbours', () => {
    expect(
      redactInviteToken(
        'https://a.example/login?previousFullPath=%252F%253Fa%253D1%2526invite%253Dab%25252Fcd%2526x%253D1%2523top&next=1#end',
      ),
    ).toBe(
      'https://a.example/login?previousFullPath=%252F%253Fa%253D1%2526invite%253D[redacted]%2526x%253D1%2523top&next=1#end',
    )
  })

  it.for([
    {
      pair: 'an & and # in a token encoded once from a nested parameter',
      url: 'https://a.example/login?p=%3Finvite%3Db%2526c%2523d%26x%3D1',
      expected: 'https://a.example/login?p=%3Finvite%3D[redacted]%26x%3D1',
    },
    {
      pair: 'an & and # in a token encoded twice from a nested fragment',
      url: 'https://a.example/login?p=%253Finvite%253Db%252526c%252523d%2523top',
      expected: 'https://a.example/login?p=%253Finvite%253D[redacted]%2523top',
    },
    {
      pair: 'an & and # in a token encoded three times from a nested parameter',
      url: 'https://a.example/login?p=%25253Finvite%25253Db%25252526c%25252523d%252526x%25253D1',
      expected:
        'https://a.example/login?p=%25253Finvite%25253D[redacted]%252526x%25253D1',
    },
    {
      pair: 'a deeply nested token from a shallower parameter',
      url: 'https://a.example/login?p=%2Fcheck%3Fp%3D%252F%253Finvite%253Dab%25252Fcd%26x%3D1',
      expected:
        'https://a.example/login?p=%2Fcheck%3Fp%3D%252F%253Finvite%253D[redacted]%26x%3D1',
    },
  ])('tells $pair', ({ url, expected }) => {
    expect(redactInviteToken(url)).toBe(expected)
  })
})

describe('redactSensitiveText', () => {
  it.for([
    {
      text: 'a@b.co,c.d@e.org;first.last+tag@sub.example.io',
      expected: '[email],[email];[email]',
    },
    {
      text: 'GET https://cloud.comfy.org/api/u/ada%40example.com failed',
      expected: 'GET https://cloud.comfy.org/api/u/[email] failed',
    },
    {
      text: 'at fn@https://billing.comfy.org/assets/index.js:1:2',
      expected: 'at fn@https://billing.comfy.org/assets/index.js:1:2',
    },
    {
      text: 'at /node_modules/@datadog/browser-rum/index.js:3:4',
      expected: 'at /node_modules/@datadog/browser-rum/index.js:3:4',
    },
    {
      text: 'POST https://cloud.comfy.org/api/billing/subscribe?promo=SPRING failed',
      expected: 'POST https://cloud.comfy.org/api/billing/subscribe failed',
    },
    {
      text: 'redirected to https://billing.comfy.org/v1/checkout#summary again',
      expected: 'redirected to https://billing.comfy.org/v1/checkout again',
    },
    {
      text: 'GET https://cloud.comfy.org/api/billing/status failed',
      expected: 'GET https://cloud.comfy.org/api/billing/status failed',
    },
    {
      text: 'https://a.example/x?q=1 then https://b.example/y#f and http://c.example/z',
      expected:
        'https://a.example/x then https://b.example/y and http://c.example/z',
    },
    {
      text: 'https://a.example/r?next=https://b.example/p?x=1 end',
      expected: 'https://a.example/r end',
    },
    {
      text: 'https://a.example/x?q=1 what? see #3',
      expected: 'https://a.example/x what? see #3',
    },
    {
      text: 'failed "https://a.example/x?client_secret=abc" twice',
      expected: 'failed "https://a.example/x" twice',
    },
    {
      text: 'retry (https://a.example/x?promo=1) now',
      expected: 'retry (https://a.example/x) now',
    },
  ])('rewrites "$text"', ({ text, expected }) => {
    expect(redactSensitiveText(text)).toBe(expected)
  })

  it('leaves a long run of query-free URLs untouched without rescanning it from every scheme', () => {
    const text = 'https://'.repeat(60_000)

    expect(redactSensitiveText(text)).toBe(text)
  })

  it('scans a long run of characters an email could start with in linear time', () => {
    vi.useRealTimers()
    const text = 'a.'.repeat(25_000)

    const started = performance.now()
    redactSensitiveText(text)

    expect(performance.now() - started).toBeLessThan(250)
  })
})
