import { describe, expect, it, vi } from 'vitest'

import { httpBillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

const WORKSPACE_ID = 'ws-studio'
const RETURN_URL = 'https://cloud.example/?settings=plan-credits&workspace=ws'
const SESSION_URL = 'https://billing.stripe.com/p/session/test'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

describe('httpBillingAddressPort', () => {
  describe('readStatus', () => {
    it('reads the served status for the asked workspace', async () => {
      vi.mocked(api.fetchApi).mockResolvedValue(
        jsonResponse({ workspace_id: WORKSPACE_ID, status: 'verified' })
      )

      await expect(
        httpBillingAddressPort.readStatus(WORKSPACE_ID)
      ).resolves.toBe('verified')
      expect(api.fetchApi).toHaveBeenCalledWith('/billing/address-status', {
        cache: 'no-store'
      })
    })

    it.for<{ name: string; respond: () => Promise<Response> }>([
      {
        name: 'a non-200 response',
        respond: async () => jsonResponse({ detail: 'nope' }, 404)
      },
      {
        name: 'an answer about another workspace',
        respond: async () =>
          jsonResponse({
            workspace_id: 'ws-other',
            status: 'correction_required'
          })
      },
      {
        name: 'a body that is not JSON',
        respond: async () => new Response('<html>', { status: 200 })
      },
      {
        name: 'a network failure',
        respond: () => Promise.reject(new TypeError('offline'))
      }
    ])('treats $name as unavailable', async ({ respond }) => {
      vi.mocked(api.fetchApi).mockImplementation(respond)

      await expect(
        httpBillingAddressPort.readStatus(WORKSPACE_ID)
      ).resolves.toBe('unavailable')
    })
  })

  describe('createProfileSession', () => {
    it('posts the workspace and return URL and opens the served session', async () => {
      vi.mocked(api.fetchApi).mockResolvedValue(
        jsonResponse({ url: SESSION_URL })
      )

      await expect(
        httpBillingAddressPort.createProfileSession(WORKSPACE_ID, RETURN_URL)
      ).resolves.toEqual({ kind: 'opened', url: SESSION_URL })
      expect(api.fetchApi).toHaveBeenCalledWith(
        '/billing/billing-profile-session',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspace_id: WORKSPACE_ID,
            return_url: RETURN_URL
          })
        }
      )
    })

    it.for<{ name: string; respond: () => Promise<Response>; reason: string }>([
      {
        name: '403',
        respond: async () => jsonResponse({}, 403),
        reason: 'forbidden'
      },
      {
        name: '409',
        respond: async () => jsonResponse({}, 409),
        reason: 'conflict'
      },
      {
        name: '502',
        respond: async () => jsonResponse({}, 502),
        reason: 'server_error'
      },
      {
        name: 'a network failure',
        respond: () => Promise.reject(new TypeError('offline')),
        reason: 'server_error'
      },
      {
        name: '200 without a URL',
        respond: async () => jsonResponse({ url: 'not a url' }),
        reason: 'unexpected_response'
      },
      {
        name: '401',
        respond: async () => jsonResponse({}, 401),
        reason: 'unexpected_response'
      }
    ])('refuses $name as $reason', async ({ respond, reason }) => {
      vi.mocked(api.fetchApi).mockImplementation(respond)

      await expect(
        httpBillingAddressPort.createProfileSession(WORKSPACE_ID, RETURN_URL)
      ).resolves.toEqual({ kind: 'refused', reason })
    })
  })
})
