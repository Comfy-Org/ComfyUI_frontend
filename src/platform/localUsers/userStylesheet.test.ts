import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

import { USER_STYLESHEET_ID, loadUserStylesheet } from './userStylesheet'

function styleEl() {
  return document.getElementById(USER_STYLESHEET_ID)
}

function cssResponse(css: string) {
  return new Response(css, { status: 200 })
}

function erroredBodyResponse() {
  const body = new ReadableStream({
    start(controller) {
      controller.error(new TypeError('connection reset'))
    },
  })
  return new Response(body, { status: 200 })
}

const multiUser = { multiUser: true }

describe('loadUserStylesheet', () => {
  beforeEach(() => {
    styleEl()?.remove()
    document.head.querySelector('link[href="user.css"]')?.remove()
  })

  describe('single-user server', () => {
    it('links user.css so relative url() resolves against the userdata directory', async () => {
      const getUserData = vi.spyOn(api, 'getUserData')

      await loadUserStylesheet({ multiUser: false })

      const link = styleEl()
      expect(link).toBeInstanceOf(HTMLLinkElement)
      expect(link?.getAttribute('rel')).toBe('stylesheet')
      expect(link?.getAttribute('href')).toBe(api.apiURL('/userdata/user.css'))
      expect(getUserData).not.toHaveBeenCalled()
    })
  })

  describe('multi-user server', () => {
    it('requests user.css through the API so the selected user is sent', async () => {
      const getUserData = vi
        .spyOn(api, 'getUserData')
        .mockResolvedValue(cssResponse('body { color: red; }'))

      await loadUserStylesheet(multiUser)

      expect(getUserData).toHaveBeenCalledWith('user.css')
      expect(styleEl()?.textContent).toBe('body { color: red; }')
      expect(document.head.firstElementChild).toBe(styleEl())
    })

    it('places the stylesheet right after the legacy user.css link', async () => {
      const legacy = document.createElement('link')
      legacy.setAttribute('href', 'user.css')
      document.head.prepend(legacy)
      vi.spyOn(api, 'getUserData').mockResolvedValue(cssResponse('a {}'))

      await loadUserStylesheet(multiUser)

      expect(legacy.nextElementSibling).toBe(styleEl())
    })

    it('replaces a previously loaded stylesheet instead of stacking', async () => {
      vi.spyOn(api, 'getUserData')
        .mockResolvedValueOnce(cssResponse('a {}'))
        .mockResolvedValueOnce(cssResponse('b {}'))

      await loadUserStylesheet(multiUser)
      await loadUserStylesheet(multiUser)

      expect(document.querySelectorAll(`#${USER_STYLESHEET_ID}`)).toHaveLength(
        1,
      )
      expect(styleEl()?.textContent).toBe('b {}')
    })

    it('removes the previous user stylesheet when the next user has none', async () => {
      vi.spyOn(api, 'getUserData')
        .mockResolvedValueOnce(cssResponse('a {}'))
        .mockResolvedValueOnce(new Response('', { status: 404 }))

      await loadUserStylesheet(multiUser)
      await loadUserStylesheet(multiUser)

      expect(styleEl()).toBeNull()
      expect(reportError).not.toHaveBeenCalled()
    })

    it('removes the previous user stylesheet while the next request is pending', async () => {
      let resolveNext: (res: Response) => void = () => {}
      vi.spyOn(api, 'getUserData')
        .mockResolvedValueOnce(cssResponse('a {}'))
        .mockReturnValueOnce(
          new Promise<Response>((resolve) => {
            resolveNext = resolve
          }),
        )

      await loadUserStylesheet(multiUser)
      expect(styleEl()?.textContent).toBe('a {}')

      const next = loadUserStylesheet(multiUser)
      expect(styleEl()).toBeNull()

      resolveNext(cssResponse('b {}'))
      await next
      expect(styleEl()?.textContent).toBe('b {}')
    })

    it('ignores an earlier response that arrives after a newer load', async () => {
      let resolveFirst: (res: Response) => void = () => {}
      vi.spyOn(api, 'getUserData')
        .mockReturnValueOnce(
          new Promise<Response>((resolve) => {
            resolveFirst = resolve
          }),
        )
        .mockResolvedValueOnce(cssResponse('b {}'))

      const first = loadUserStylesheet(multiUser)
      await loadUserStylesheet(multiUser)
      resolveFirst(cssResponse('a {}'))
      await first

      expect(styleEl()?.textContent).toBe('b {}')
    })

    it('reports an unexpected status once without installing CSS', async () => {
      vi.spyOn(api, 'getUserData').mockResolvedValue(
        new Response('', { status: 500 }),
      )

      await loadUserStylesheet(multiUser)

      expect(styleEl()).toBeNull()
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        expect.objectContaining({
          errorType: 'failure_loading_user_stylesheet',
          tags: { status: 500 },
        }),
      )
    })

    it.for([
      {
        name: 'a rejected request',
        respond: () => Promise.reject(new TypeError('offline')),
      },
      {
        name: 'a failed body read',
        respond: () => Promise.resolve(erroredBodyResponse()),
      },
    ])('reports $name once without installing CSS', async ({ respond }) => {
      vi.spyOn(api, 'getUserData').mockImplementation(respond)

      await expect(loadUserStylesheet(multiUser)).resolves.toBeUndefined()

      expect(styleEl()).toBeNull()
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        expect.objectContaining({
          errorType: 'failure_loading_user_stylesheet',
        }),
      )
    })
  })
})
