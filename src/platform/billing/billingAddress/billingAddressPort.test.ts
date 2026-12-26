import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import { httpBillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'))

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
        jsonResponse({ workspace_id: WORKSPACE_ID, status: 'verified' }),
      )

      await expect(
        httpBillingAddressPort.readStatus(WORKSPACE_ID),
      ).resolves.toEqual({ status: 'verified' })
      expect(api.fetchApi).toHaveBeenCalledWith('/billing/address-status', {
        cache: 'no-store',
      })
      expect(reportError).not.toHaveBeenCalled()
    })

    it.for<{ name: string; served: object; read: object }>([
      {
        name: 'the skipped reload that authorizes a correction',
        served: { status: 'correction_required', skipped_reload_id: 'skip-1' },
        read: { status: 'correction_required', skippedReloadId: 'skip-1' },
      },
      {
        name: 'no skipped reload for a review-based correction',
        served: { status: 'correction_required' },
        read: { status: 'correction_required' },
      },
    ])('reads $name', async ({ served, read }) => {
      vi.mocked(api.fetchApi).mockResolvedValue(
        jsonResponse({ workspace_id: WORKSPACE_ID, ...served }),
      )

      await expect(
        httpBillingAddressPort.readStatus(WORKSPACE_ID),
      ).resolves.toEqual(read)
    })

    it.for<{
      name: string
      respond: () => Promise<Response>
      report: { sentryMode?: 'never' } | null
    }>([
      {
        name: 'a skipped reload ID the contract does not allow',
        respond: async () =>
          jsonResponse({
            workspace_id: WORKSPACE_ID,
            status: 'correction_required',
            skipped_reload_id: '',
          }),
        report: {},
      },
      {
        name: 'a non-200 response',
        respond: async () => jsonResponse({ detail: 'nope' }, 500),
        report: {},
      },
      {
        name: 'a body the contract does not allow',
        respond: async () =>
          jsonResponse({ workspace_id: WORKSPACE_ID, status: 'renamed' }),
        report: {},
      },
      {
        name: 'a body that is not JSON',
        respond: async () => new Response('<html>', { status: 200 }),
        report: {},
      },
      {
        name: 'a network failure',
        respond: () => Promise.reject(new TypeError('offline')),
        report: { sentryMode: 'never' },
      },
      {
        name: 'an answer about another workspace',
        respond: async () =>
          jsonResponse({
            workspace_id: 'ws-other',
            status: 'correction_required',
          }),
        report: null,
      },
      {
        name: 'an unconfirmed answer',
        respond: async () =>
          jsonResponse({ workspace_id: WORKSPACE_ID, status: 'unconfirmed' }),
        report: null,
      },
    ])(
      'treats $name as unavailable and reports only a failed read',
      async ({ respond, report }) => {
        vi.mocked(api.fetchApi).mockImplementation(respond)

        await expect(
          httpBillingAddressPort.readStatus(WORKSPACE_ID),
        ).resolves.toEqual({ status: 'unavailable' })
        if (report === null) expect(reportError).not.toHaveBeenCalled()
        else
          expect(reportError).toHaveBeenCalledExactlyOnceWith(
            expect.any(Error),
            {
              errorType: 'billing_address_status_read_failure',
              surface: 'billing',
              ...report,
            },
          )
      },
    )
  })

  describe('createProfileSession', () => {
    it('posts the workspace and return URL and opens the served session', async () => {
      vi.mocked(api.fetchApi).mockResolvedValue(
        jsonResponse({ url: SESSION_URL }),
      )

      await expect(
        httpBillingAddressPort.createProfileSession(WORKSPACE_ID, RETURN_URL),
      ).resolves.toEqual({ kind: 'opened', url: SESSION_URL })
      expect(api.fetchApi).toHaveBeenCalledWith(
        '/billing/billing-profile-session',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspace_id: WORKSPACE_ID,
            return_url: RETURN_URL,
          }),
        },
      )
    })

    it('posts the skipped reload that authorizes the correction', async () => {
      vi.mocked(api.fetchApi).mockResolvedValue(
        jsonResponse({ url: SESSION_URL }),
      )

      await httpBillingAddressPort.createProfileSession(
        WORKSPACE_ID,
        RETURN_URL,
        'skip-1',
      )

      const [, request] = vi.mocked(api.fetchApi).mock.calls[0]
      expect(JSON.parse(String(request?.body))).toEqual({
        workspace_id: WORKSPACE_ID,
        return_url: RETURN_URL,
        skipped_reload_id: 'skip-1',
      })
    })

    it.for<{
      name: string
      respond: () => Promise<Response>
      reason: string
      report: { sentryMode?: 'never' } | null
    }>([
      {
        name: '403',
        respond: async () => jsonResponse({}, 403),
        reason: 'forbidden',
        report: null,
      },
      {
        name: '409',
        respond: async () => jsonResponse({}, 409),
        reason: 'conflict',
        report: null,
      },
      {
        name: '502',
        respond: async () => jsonResponse({}, 502),
        reason: 'server_error',
        report: {},
      },
      {
        name: 'a network failure',
        respond: () => Promise.reject(new TypeError('offline')),
        reason: 'server_error',
        report: { sentryMode: 'never' },
      },
      {
        name: '200 without a URL',
        respond: async () => jsonResponse({ url: 'not a url' }),
        reason: 'unexpected_response',
        report: {},
      },
      {
        name: '401',
        respond: async () => jsonResponse({}, 401),
        reason: 'unexpected_response',
        report: {},
      },
    ])(
      'refuses $name as $reason and reports only an unexpected failure',
      async ({ respond, reason, report }) => {
        vi.mocked(api.fetchApi).mockImplementation(respond)

        await expect(
          httpBillingAddressPort.createProfileSession(WORKSPACE_ID, RETURN_URL),
        ).resolves.toEqual({ kind: 'refused', reason })
        if (report === null) expect(reportError).not.toHaveBeenCalled()
        else
          expect(reportError).toHaveBeenCalledExactlyOnceWith(
            expect.any(Error),
            {
              errorType: 'billing_address_session_failure',
              surface: 'billing',
              ...report,
            },
          )
      },
    )
  })
})
