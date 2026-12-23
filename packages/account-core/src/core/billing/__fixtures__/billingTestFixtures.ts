import { vi } from 'vitest'

import type {
  BillingHttpResponse,
  BillingRequest,
  BillingResult,
  BillingTransport,
} from '#/core/billing/billingContracts'
import type { SessionClient, SessionSnapshot } from '#/core/session'
import type { AccountCredential } from '#/core/sessionContracts'

export function credential(
  overrides: Partial<AccountCredential> = {},
): AccountCredential {
  return {
    token: 'workspace-jwt',
    expiresAt: Date.now() + 60 * 60 * 1000,
    uid: 'uid-1',
    workspace: { id: 'ws-1', name: 'Personal', type: 'personal' },
    role: 'owner',
    permissions: ['workspace:read'],
    ...overrides,
  }
}

export function authenticated(session: AccountCredential): SessionSnapshot {
  return {
    phase: 'authenticated',
    user: { uid: session.uid, getIdToken: async () => 'id-token' },
    session,
  }
}

export type SessionFake = Pick<SessionClient, 'getSnapshot' | 'subscribe'>

export function httpOk(
  body: unknown,
  headers: Record<string, string> = {},
): BillingResult<BillingHttpResponse> {
  return {
    status: 'ok',
    value: {
      httpStatus: 200,
      body,
      header: (name) => headers[name] ?? null,
    },
  }
}

export function httpStatus(status: number): BillingResult<BillingHttpResponse> {
  return {
    status: 'ok',
    value: { httpStatus: status, body: {}, header: () => null },
  }
}

export function fakeTransport(answers: BillingResult<BillingHttpResponse>[]) {
  const calls: BillingRequest[] = []
  let index = 0
  const transport: BillingTransport = vi.fn(async (request) => {
    calls.push(request)
    const answer = answers[Math.min(index, answers.length - 1)]
    index++
    return answer
  })
  return { transport, calls }
}
