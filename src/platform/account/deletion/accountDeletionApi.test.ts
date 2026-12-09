import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAxiosInstance } = vi.hoisted(() => ({
  mockAxiosInstance: {
    get: vi.fn(),
    post: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } }
  }
}))

vi.mock<unknown>(import('axios'), () => ({
  default: {
    create: vi.fn(() => mockAxiosInstance),
    isAxiosError: (err: unknown) =>
      err !== null &&
      typeof err === 'object' &&
      (err as Record<string, unknown>).isAxiosError === true
  }
}))

vi.mock(import('@/platform/remote/ingest/ingestApiUrl'), () => ({
  ingestApiUrl: (path: string) => `/api${path}`
}))

import { setIngestApiAuth } from '@/platform/remote/ingest/ingestApi'
import type { IngestApiAuth } from '@/platform/remote/ingest/ingestApi'

import {
  readAccountDeletionEligibility,
  requestAccountDeletion
} from './accountDeletionApi'

const WORKSPACE_HEADER = { Authorization: 'Bearer workspace-token' } as const
const FIREBASE_HEADER = { Authorization: 'Bearer firebase-id-token' } as const

const auth = {
  getWorkspaceAuthHeader: vi.fn<IngestApiAuth['getWorkspaceAuthHeader']>(),
  getFirebaseAuthHeader: vi.fn<IngestApiAuth['getFirebaseAuthHeader']>(),
  attachRetryInterceptor: vi.fn()
}

function rejection(status: number, data: unknown) {
  return {
    isAxiosError: true,
    message: `Request failed with status code ${status}`,
    response: { status, headers: {}, data }
  }
}

beforeEach(() => {
  setIngestApiAuth(auth)
  auth.getWorkspaceAuthHeader.mockResolvedValue(WORKSPACE_HEADER)
  auth.getFirebaseAuthHeader.mockResolvedValue(FIREBASE_HEADER)
})

describe('readAccountDeletionEligibility', () => {
  it('passes the blockers through as ingest sent them', async () => {
    mockAxiosInstance.get.mockResolvedValue({
      data: {
        can_delete_account: false,
        blockers: ['billing_active', 'team_workspace_owner'],
        denied_reasons: { can_delete_account: 'billing_active' }
      }
    })

    expect(await readAccountDeletionEligibility()).toEqual({
      ok: true,
      canDelete: false,
      blockers: ['billing_active', 'team_workspace_owner']
    })
    expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/user/deletion', {
      headers: WORKSPACE_HEADER
    })
  })

  it.for([
    [
      'a failed request',
      () => mockAxiosInstance.get.mockRejectedValue(rejection(500, {}))
    ],
    [
      'a malformed body',
      () => mockAxiosInstance.get.mockResolvedValue({ data: { blockers: 'x' } })
    ]
  ] as const)('reports %s as unavailable', async ([, arrange]) => {
    arrange()
    expect(await readAccountDeletionEligibility()).toEqual({ ok: false })
  })
})

describe('requestAccountDeletion', () => {
  it('sends the Firebase ID token and the typed email', async () => {
    mockAxiosInstance.post.mockResolvedValue({
      data: { deletion_requested: true }
    })

    expect(await requestAccountDeletion('me@example.com')).toEqual({
      status: 'requested'
    })
    expect(mockAxiosInstance.post).toHaveBeenCalledWith(
      '/api/user/deletion',
      { confirm_email: 'me@example.com' },
      { headers: FIREBASE_HEADER, __skipUnifiedRemint: true }
    )
    expect(auth.getWorkspaceAuthHeader).not.toHaveBeenCalled()
  })

  it.for([
    [
      403,
      { code: 'RECENT_SIGN_IN_REQUIRED', message: 'x' },
      { status: 'recent_sign_in_required' }
    ],
    [
      400,
      { code: 'EMAIL_MISMATCH', message: 'x' },
      { status: 'email_mismatch' }
    ],
    [
      409,
      {
        code: 'ACCOUNT_DELETION_BLOCKED',
        message: 'x',
        can_delete_account: false,
        blockers: ['team_workspace_owner']
      },
      { status: 'blocked', blockers: ['team_workspace_owner'] }
    ],
    [
      500,
      {
        code: 'WORKFLOW_START_FAILED',
        message: 'Failed to start deletion workflow'
      },
      { status: 'failed', message: 'Failed to start deletion workflow' }
    ]
  ] as const)(
    'maps a %i %o to its outcome',
    async ([status, body, outcome]) => {
      mockAxiosInstance.post.mockRejectedValue(rejection(status, body))
      expect(await requestAccountDeletion('me@example.com')).toEqual(outcome)
    }
  )
})
