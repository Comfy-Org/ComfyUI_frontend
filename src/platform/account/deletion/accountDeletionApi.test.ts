import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { AxiosError } from 'axios'
import type { AxiosResponse } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/remote/ingest/ingestApiUrl'), () => ({
  ingestApiUrl: (path: string) => `/api${path}`,
}))

import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import type { IngestApiAuth } from '@/platform/remote/ingest/ingestApi'

import {
  readAccountDeletionEligibility,
  requestAccountDeletion,
} from './accountDeletionApi'

const WORKSPACE_HEADER = { Authorization: 'Bearer workspace-token' } as const
const FIREBASE_HEADER = { Authorization: 'Bearer firebase-id-token' } as const

const auth = {
  getWorkspaceAuthHeader: vi.fn<IngestApiAuth['getWorkspaceAuthHeader']>(),
  getFirebaseAuthHeader: vi.fn<IngestApiAuth['getFirebaseAuthHeader']>(),
  attachRetryInterceptor: vi.fn(),
}

function rejection(status: number, data: unknown) {
  return new AxiosError(
    `Request failed with status code ${status}`,
    AxiosError.ERR_BAD_RESPONSE,
    undefined,
    undefined,
    fromPartial<AxiosResponse>({ status, headers: {}, data }),
  )
}

function ok(data: unknown) {
  return fromPartial<AxiosResponse>({ status: 200, data })
}

let get: MockInstance<typeof ingestApiClient.get>
let post: MockInstance<typeof ingestApiClient.post>

beforeEach(() => {
  get = vi.spyOn(ingestApiClient, 'get')
  post = vi.spyOn(ingestApiClient, 'post')
  setIngestApiAuth(auth)
  auth.getWorkspaceAuthHeader.mockResolvedValue(WORKSPACE_HEADER)
  auth.getFirebaseAuthHeader.mockResolvedValue(FIREBASE_HEADER)
})

describe('readAccountDeletionEligibility', () => {
  it('passes the blockers through as ingest sent them', async () => {
    get.mockResolvedValue(
      ok({
        can_delete_account: false,
        blockers: ['billing_active', 'team_workspace_owner'],
        denied_reasons: { can_delete_account: 'billing_active' },
      }),
    )

    expect(await readAccountDeletionEligibility()).toEqual({
      ok: true,
      canDelete: false,
      blockers: ['billing_active', 'team_workspace_owner'],
    })
    expect(get).toHaveBeenCalledWith('/api/user/deletion', {
      headers: WORKSPACE_HEADER,
    })
  })

  it.for([
    [
      'a failed request',
      'account_deletion_eligibility_failed',
      () => get.mockRejectedValue(rejection(500, {})),
    ],
    [
      'a malformed body',
      'account_deletion_eligibility_malformed',
      () => get.mockResolvedValue(ok({ blockers: 'x' })),
    ],
    [
      'a blocker the generated contract does not list',
      'account_deletion_eligibility_malformed',
      () =>
        get.mockResolvedValue(
          ok({ can_delete_account: false, blockers: ['new_reason'] }),
        ),
    ],
  ] as const)('reports %s as unavailable', async ([, errorType, arrange]) => {
    arrange()
    expect(await readAccountDeletionEligibility()).toEqual({ ok: false })
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType }),
    )
  })
})

describe('requestAccountDeletion', () => {
  it('sends the Firebase ID token and the typed email', async () => {
    post.mockResolvedValue(ok({ deletion_requested: true }))

    expect(await requestAccountDeletion('me@example.com')).toEqual({
      status: 'requested',
    })
    expect(post).toHaveBeenCalledWith(
      '/api/user/deletion',
      { confirm_email: 'me@example.com' },
      { headers: FIREBASE_HEADER, __skipUnifiedRemint: true },
    )
    expect(auth.getWorkspaceAuthHeader).not.toHaveBeenCalled()
  })

  it.for([
    [
      403,
      { code: 'RECENT_SIGN_IN_REQUIRED', message: 'x' },
      { status: 'recent_sign_in_required' },
    ],
    [
      401,
      { code: 'UNAUTHORIZED', message: 'invalid credentials' },
      { status: 'recent_sign_in_required' },
    ],
    [
      400,
      { code: 'EMAIL_MISMATCH', message: 'x' },
      { status: 'email_mismatch' },
    ],
    [
      409,
      {
        code: 'ACCOUNT_DELETION_BLOCKED',
        message: 'x',
        can_delete_account: false,
        blockers: ['team_workspace_owner'],
        denied_reasons: { can_delete_account: 'team_workspace_owner' },
      },
      { status: 'blocked', blockers: ['team_workspace_owner'] },
    ],
    [
      500,
      {
        code: 'WORKFLOW_START_FAILED',
        message: 'Failed to start deletion workflow',
      },
      { status: 'failed', message: 'Failed to start deletion workflow' },
    ],
  ] as const)(
    'maps a %i %o to its outcome',
    async ([status, body, outcome]) => {
      post.mockRejectedValue(rejection(status, body))
      expect(await requestAccountDeletion('me@example.com')).toEqual(outcome)
    },
  )

  it('reports a failure it cannot explain, without the request credentials', async () => {
    post.mockRejectedValue(rejection(500, { code: 'X', message: 'boom' }))

    await requestAccountDeletion('me@example.com')

    expect(reportError).toHaveBeenCalledWith(
      expect.not.objectContaining({ config: expect.anything() }),
      expect.objectContaining({
        errorType: 'account_deletion_request_failed',
        context: { status: 500, reason: 'X' },
      }),
    )
    expect(vi.mocked(reportError).mock.calls[0][0]).not.toBeInstanceOf(
      AxiosError,
    )
  })

  it('reports a failed eligibility read without the request credentials', async () => {
    get.mockRejectedValue(rejection(503, {}))

    await readAccountDeletionEligibility()

    expect(vi.mocked(reportError).mock.calls[0][0]).not.toBeInstanceOf(
      AxiosError,
    )
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ context: { status: 503 } }),
    )
  })

  it.for([
    [400, { code: 'EMAIL_MISMATCH', message: 'x' }],
    [401, { code: 'UNAUTHORIZED', message: 'x' }],
  ] as const)(
    'leaves the %i refusal the dialog explains out of telemetry',
    async ([status, body]) => {
      post.mockRejectedValue(rejection(status, body))

      await requestAccountDeletion('me@example.com')

      expect(reportError).not.toHaveBeenCalled()
    },
  )
})
