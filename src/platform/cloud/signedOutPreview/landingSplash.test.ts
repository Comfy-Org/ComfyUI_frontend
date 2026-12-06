import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  holdSplashForLanding,
  releaseSplash,
  splashHeldForLanding
} from '@/platform/cloud/signedOutPreview/landingSplash'
import {
  guestReturnPending,
  isSignedOutPreview
} from '@/platform/cloud/signedOutPreview/signedOutPreview'

vi.mock(import('@/platform/cloud/signedOutPreview/signedOutPreview'), () => ({
  isSignedOutPreview: vi.fn(() => false),
  guestReturnPending: vi.fn(() => false)
}))

function addSplash(): HTMLElement {
  const splash = document.createElement('div')
  splash.id = 'splash-loader'
  document.body.append(splash)
  return splash
}

function shownSplash(): HTMLElement | null {
  return document.getElementById('splash-loader')
}

beforeEach(() => {
  releaseSplash()
})

describe('the loading logo held for the landing', () => {
  it.for([
    { guest: true, returning: false, held: true },
    { guest: false, returning: true, held: true },
    { guest: false, returning: false, held: false }
  ])(
    'guest $guest, back from sign-up $returning: held $held',
    ({ guest, returning, held }) => {
      vi.mocked(isSignedOutPreview).mockReturnValue(guest)
      vi.mocked(guestReturnPending).mockReturnValue(returning)

      expect(holdSplashForLanding()).toBe(held)
      expect(splashHeldForLanding()).toBe(held)
    }
  )

  it('removes the logo and the hold on release after a hold', () => {
    addSplash()
    vi.mocked(isSignedOutPreview).mockReturnValue(true)
    holdSplashForLanding()

    releaseSplash()

    expect(shownSplash()).toBeNull()
    expect(splashHeldForLanding()).toBe(false)
  })

  it('leaves the logo in place on release when this boot did not hold it', () => {
    addSplash()
    holdSplashForLanding()

    releaseSplash()

    expect(shownSplash()).not.toBeNull()
  })

  it('puts the logo back over the page for a guest back from sign-up after the sign-in page took it down', () => {
    const splash = addSplash()
    vi.mocked(isSignedOutPreview).mockReturnValue(true)
    holdSplashForLanding()
    releaseSplash()
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    vi.mocked(guestReturnPending).mockReturnValue(true)

    expect(holdSplashForLanding()).toBe(true)

    expect(shownSplash()).toBe(splash)
  })

  it('takes the logo down on its own when the landing never says it settled', () => {
    addSplash()
    vi.mocked(guestReturnPending).mockReturnValue(true)
    holdSplashForLanding()

    vi.advanceTimersByTime(7_000)
    expect(shownSplash()).not.toBeNull()

    vi.advanceTimersByTime(1_000)
    expect(shownSplash()).toBeNull()
    expect(splashHeldForLanding()).toBe(false)
  })

  it('keeps the first time limit when the hold is asked for again', () => {
    addSplash()
    vi.mocked(guestReturnPending).mockReturnValue(true)
    holdSplashForLanding()
    vi.advanceTimersByTime(7_000)

    expect(holdSplashForLanding()).toBe(true)
    vi.advanceTimersByTime(1_000)

    expect(shownSplash()).toBeNull()
  })
})

describe('the visit through a shared app', () => {
  async function freshVisit(guest: boolean, returning: boolean) {
    vi.resetModules()
    const preview =
      await import('@/platform/cloud/signedOutPreview/signedOutPreview')
    vi.mocked(preview.isSignedOutPreview).mockReturnValue(guest)
    vi.mocked(preview.guestReturnPending).mockReturnValue(returning)
    return import('@/platform/cloud/signedOutPreview/landingSplash')
  }

  it.for([
    { guest: true, returning: false, visit: true },
    { guest: false, returning: true, visit: true },
    { guest: false, returning: false, visit: false }
  ])(
    'guest $guest, back from sign-up $returning: came through a shared app $visit',
    async ({ guest, returning, visit }) => {
      const splash = await freshVisit(guest, returning)
      expect(splash.cameThroughSharedApp()).toBe(false)

      splash.holdSplashForLanding()

      expect(splash.cameThroughSharedApp()).toBe(visit)
    }
  )

  it('stays a shared-app visit after the logo is gone', async () => {
    const splash = await freshVisit(false, true)
    splash.holdSplashForLanding()

    splash.releaseSplash()

    expect(splash.cameThroughSharedApp()).toBe(true)
  })
})
