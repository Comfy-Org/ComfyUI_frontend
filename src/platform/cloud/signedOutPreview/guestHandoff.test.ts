import { beforeEach, describe, expect, it } from 'vitest'

import {
  LANDING_DRAFT_KEY,
  SIGNED_IN_RETURN_KEY,
  markGuestReturn,
  sharePath,
  signUpPath,
  storeLandingDraft
} from '@/platform/cloud/signedOutPreview/guestHandoff'

beforeEach(() => {
  sessionStorage.clear()
})

describe('sharePath', () => {
  it('opens the share in the app', () => {
    expect(sharePath('a b')).toBe('/?share=a%20b')
  })
})

describe('signUpPath', () => {
  it('returns to the same share after sign-up', () => {
    const url = new URL(signUpPath('abc'), 'https://cloud.example')

    expect(url.pathname).toBe('/cloud/signup')
    expect(decodeURIComponent(url.searchParams.get('previousFullPath')!)).toBe(
      '/?share=abc'
    )
  })
})

describe('storeLandingDraft', () => {
  it('keeps the draft for the share under the landing key', () => {
    storeLandingDraft({ shareId: 'abc', values: { 'g:1:prompt': 'a cat' } })

    expect(JSON.parse(sessionStorage.getItem(LANDING_DRAFT_KEY)!)).toEqual({
      shareId: 'abc',
      values: { 'g:1:prompt': 'a cat' }
    })
  })
})

describe('markGuestReturn', () => {
  it('marks the share the guest comes back to', () => {
    markGuestReturn('abc')

    expect(sessionStorage.getItem(SIGNED_IN_RETURN_KEY)).toBe('abc')
  })
})
