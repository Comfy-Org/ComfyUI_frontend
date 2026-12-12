import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

import { USER_STYLESHEET_ID, loadUserStylesheet } from './userStylesheet'

function styleEl() {
  return document.getElementById(USER_STYLESHEET_ID)
}

describe('loadUserStylesheet', () => {
  beforeEach(() => {
    styleEl()?.remove()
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

  it('replaces a previously loaded stylesheet instead of stacking', async () => {
    vi.spyOn(api, 'getUserData')
      .mockResolvedValueOnce(new Response('a {}', { status: 200 }))
      .mockResolvedValueOnce(new Response('b {}', { status: 200 }))

    await loadUserStylesheet()
    await loadUserStylesheet()

    expect(document.querySelectorAll(`#${USER_STYLESHEET_ID}`)).toHaveLength(1)
    expect(styleEl()?.textContent).toBe('b {}')
  })

  it.for([404, 500])(
    'adds nothing when the server answers %i',
    async (status) => {
      vi.spyOn(api, 'getUserData').mockResolvedValue(
        new Response('', { status })
      )

      await loadUserStylesheet()

      expect(styleEl()).toBeNull()
    }
  )

  it('adds nothing when the request fails', async () => {
    vi.spyOn(api, 'getUserData').mockRejectedValue(new TypeError('offline'))

    await expect(loadUserStylesheet()).resolves.toBeUndefined()
    expect(styleEl()).toBeNull()
  })
})
