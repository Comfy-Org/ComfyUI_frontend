import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

import { USER_STYLESHEET_ID, loadUserStylesheet } from './userStylesheet'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn()
}))

function styleEl() {
  return document.getElementById(USER_STYLESHEET_ID)
}

describe('loadUserStylesheet', () => {
  beforeEach(() => {
    styleEl()?.remove()
    document.head.querySelector('link[href="user.css"]')?.remove()
  })

  it('requests user.css through the API so the selected user is sent', async () => {
    const getUserData = vi
      .spyOn(api, 'getUserData')
      .mockResolvedValue(new Response('body { color: red; }', { status: 200 }))

    await loadUserStylesheet()

    expect(getUserData).toHaveBeenCalledWith('user.css')
    expect(styleEl()?.textContent).toBe('body { color: red; }')
    expect(document.head.firstElementChild).toBe(styleEl())
  })

  it('places the stylesheet right after the legacy user.css link', async () => {
    const legacy = document.createElement('link')
    legacy.setAttribute('href', 'user.css')
    document.head.prepend(legacy)
    vi.spyOn(api, 'getUserData').mockResolvedValue(
      new Response('a {}', { status: 200 })
    )

    await loadUserStylesheet()

    expect(legacy.nextElementSibling).toBe(styleEl())
  })

  it('replaces a previously loaded stylesheet instead of stacking', async () => {
    vi.spyOn(api, 'getUserData')
      .mockResolvedValueOnce(new Response('a {}', { status: 200 }))
      .mockResolvedValueOnce(new Response('b {}', { status: 200 }))

    await loadUserStylesheet()
    await loadUserStylesheet()

    expect(document.querySelectorAll(`#${USER_STYLESHEET_ID}`)).toHaveLength(1)
    expect(styleEl()?.textContent).toBe('b {}')
  })

  it('treats a missing user.css as normal', async () => {
    vi.spyOn(api, 'getUserData').mockResolvedValue(
      new Response('', { status: 404 })
    )

    await loadUserStylesheet()

    expect(styleEl()).toBeNull()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports an unexpected status and keeps the current stylesheet', async () => {
    vi.spyOn(api, 'getUserData')
      .mockResolvedValueOnce(new Response('a {}', { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 500 }))

    await loadUserStylesheet()
    await loadUserStylesheet()

    expect(styleEl()?.textContent).toBe('a {}')
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'failure_loading_user_stylesheet' })
    )
  })

  it('reports a failed request', async () => {
    vi.spyOn(api, 'getUserData').mockRejectedValue(new TypeError('offline'))

    await expect(loadUserStylesheet()).resolves.toBeUndefined()
    expect(styleEl()).toBeNull()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'failure_loading_user_stylesheet' })
    )
  })
})
