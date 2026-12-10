import { respondToFetch } from '@comfyorg/test-utils/fetch'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/platform/auth/stores/authStore'
import { workspaceReturnHref } from '@/platform/workspace/utils/workspaceReturn'

import {
  cancelWorkspaceSignInHandoff,
  captureSignInHandoff,
  needsWorkspaceAccountChoice,
  redeemSignInHandoff,
  resolveWorkspaceAccountChoice,
  trackWorkspaceSignInBoot
} from './workspaceSignInHandoff'

vi.mock(import('firebase/auth'))
vi.mock(import('@/i18n'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const WORKSPACE_ORIGIN = 'https://app.example.com'
const EXCHANGE_URL = '/api/auth/desktop-login-codes/exchange'
const CODE = `dlc_${'A'.repeat(43)}`

interface Reply {
  data: unknown
  origin?: string
  source?: 'opener' | 'other'
}

function workspaceOpener(reply: Reply | null, { closed = false } = {}) {
  const requests: { message: unknown; targetOrigin: string }[] = []
  const opener = {
    closed,
    postMessage: vi.fn((message: unknown, targetOrigin: string) => {
      requests.push({ message, targetOrigin })
      if (!reply) return
      globalThis.dispatchEvent(
        new MessageEvent('message', {
          data: reply.data,
          origin: reply.origin ?? WORKSPACE_ORIGIN,
          source: fromPartial<Window>(reply.source === 'other' ? {} : opener)
        })
      )
    })
  }
  vi.stubGlobal('opener', opener)
  return requests
}

function completeExchange(customToken = 'custom-token') {
  return () =>
    new Response(
      JSON.stringify({ status: 'complete', custom_token: customToken }),
      { status: 200 }
    )
}

function openFromWorkspace(href = '/?workspace=ws-1&workspace_sign_in=1') {
  globalThis.history.replaceState(null, '', href)
  captureSignInHandoff()
}

function redeem() {
  return redeemSignInHandoff(useAuthStore().loginWithCustomToken)
}

async function expectFailedHandoff() {
  const handoff = await redeem()
  expect(handoff).toEqual({ kind: 'failed' })
  expect(needsWorkspaceAccountChoice()).toBe(true)
}

const codeReply: Reply = {
  data: { type: 'comfy.workspace-sign-in.code', code: CODE }
}

describe('workspace sign-in handoff', () => {
  beforeEach(() => {
    sessionStorage.clear()
    resolveWorkspaceAccountChoice()
    vi.stubEnv('VITE_STAGING_WORKSPACE_ORIGIN', WORKSPACE_ORIGIN)
    vi.mocked(useAuthStore().loginWithCustomToken).mockResolvedValue(
      fromPartial({ user: { uid: 'uid-b' } })
    )
  })

  it('offers a return to the active workspace after a marked editor launch and reload', () => {
    openFromWorkspace('/?workspace=ws-1&deployment=dep-1&workspace_sign_in=1')
    openFromWorkspace('/')

    const href = workspaceReturnHref('ws-2')
    expect(href).not.toBeNull()
    const url = new URL(href!)
    expect(url.origin).toBe(WORKSPACE_ORIGIN)
    expect(url.pathname).toBe('/')
    expect(url.searchParams.get('workspace')).toBe('ws-2')
    expect(url.searchParams.has('deployment')).toBe(false)
  })

  it('omits the return link on a direct editor visit', () => {
    openFromWorkspace('/?workspace=ws-1')
    expect(workspaceReturnHref('ws-1')).toBeNull()
  })

  it('keeps account choice for a marked launch when the Cloud build disables redemption', async () => {
    vi.stubEnv('VITE_DISABLE_WORKSPACE_SIGN_IN_HANDOFF', 'true')
    openFromWorkspace()

    expect(needsWorkspaceAccountChoice()).toBe(true)
    await expect(redeem()).resolves.toEqual({ kind: 'none' })
    expect(location.search).toBe('?workspace=ws-1')
    openFromWorkspace('/?workspace=ws-1')
    expect(needsWorkspaceAccountChoice()).toBe(true)
  })

  it('restores a saved account choice after reloading without a launch marker', async () => {
    sessionStorage.setItem('Comfy.WorkspaceSignIn.AccountChoice', '1')
    openFromWorkspace('/?workspace=ws-1')

    expect(needsWorkspaceAccountChoice()).toBe(true)
    await expect(redeem()).resolves.toEqual({ kind: 'none' })

    resolveWorkspaceAccountChoice()
    expect(needsWorkspaceAccountChoice()).toBe(false)
  })

  it('takes the request off the URL and keeps the rest of the address', async () => {
    openFromWorkspace('/?workspace=ws-1&workspace_sign_in=1#keep')

    expect(
      globalThis.location.pathname +
        globalThis.location.search +
        globalThis.location.hash
    ).toBe('/?workspace=ws-1#keep')
    await expectFailedHandoff()
  })

  it('asks only the configured Workspace origin, then signs in with the token its code releases', async () => {
    const requests = workspaceOpener(codeReply)
    respondToFetch(EXCHANGE_URL, completeExchange('token-for-b'))
    openFromWorkspace()

    const handoff = await redeemSignInHandoff(
      useAuthStore().loginWithCustomToken
    )

    expect(handoff).toEqual({ kind: 'signed_in', uid: 'uid-b' })
    expect(requests).toEqual([
      {
        message: {
          type: 'comfy.workspace-sign-in.request',
          code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/)
        },
        targetOrigin: WORKSPACE_ORIGIN
      }
    ])
    const [, init] = vi.mocked(fetch).mock.calls[0]
    const exchange = JSON.parse(String(init?.body))
    expect(exchange.code).toBe(CODE)
    expect(exchange.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(useAuthStore().loginWithCustomToken).toHaveBeenCalledWith(
      'token-for-b',
      expect.any(AbortSignal),
      expect.any(Function)
    )
    expect(globalThis.opener).toBeNull()
  })

  it('does nothing when Cloud was not opened for a Workspace sign-in', async () => {
    const requests = workspaceOpener(null)
    openFromWorkspace('/?workspace=ws-1')

    const handoff = await redeemSignInHandoff(
      useAuthStore().loginWithCustomToken
    )

    expect(handoff).toEqual({ kind: 'none' })
    expect(requests).toEqual([])
    expect(needsWorkspaceAccountChoice()).toBe(false)
  })

  it.for([
    ['another origin', { origin: 'https://attacker.example' }],
    ['another window', { source: 'other' }]
  ] as const)(
    'ignores a code from %s and leaves the sign-in alone',
    async ([, sender]) => {
      vi.useFakeTimers()
      const requests = workspaceOpener({ ...codeReply, ...sender })
      openFromWorkspace()

      const redeemed = expectFailedHandoff()
      await vi.waitFor(() => expect(requests).toHaveLength(1))
      await vi.advanceTimersByTimeAsync(25_000)
      await redeemed

      expect(fetch).not.toHaveBeenCalled()
      expect(useAuthStore().loginWithCustomToken).not.toHaveBeenCalled()
    }
  )

  it('tells the user when Workspace could not sign Cloud in', async () => {
    workspaceOpener({ data: { type: 'comfy.workspace-sign-in.failed' } })
    openFromWorkspace()

    await expectFailedHandoff()

    expect(fetch).not.toHaveBeenCalled()
  })

  it('tells the user when no Workspace tab opened Cloud', async () => {
    openFromWorkspace()

    await expectFailedHandoff()

    expect(useAuthStore().loginWithCustomToken).not.toHaveBeenCalled()
  })

  it.for([
    ['the code expired or was used', () => new Response('{}', { status: 404 })],
    [
      'the code was never redeemed',
      () => new Response(JSON.stringify({ status: 'pending' }), { status: 200 })
    ],
    [
      'Cloud is unreachable',
      () => Promise.reject(new TypeError('Failed to fetch'))
    ]
  ] as const)(
    'keeps the current sign-in and tells the user when %s',
    async ([, respond]) => {
      workspaceOpener(codeReply)
      respondToFetch(EXCHANGE_URL, respond)
      openFromWorkspace()

      await expectFailedHandoff()

      expect(useAuthStore().loginWithCustomToken).not.toHaveBeenCalled()
    }
  )

  it('stops waiting for a Workspace reply when manual sign-in starts', async () => {
    const requests = workspaceOpener(null)
    openFromWorkspace()

    const recovery = expectFailedHandoff()
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    void cancelWorkspaceSignInHandoff()
    await recovery

    expect(fetch).not.toHaveBeenCalled()
    expect(useAuthStore().loginWithCustomToken).not.toHaveBeenCalled()
    expect(globalThis.opener).toBeNull()
  })

  it('lets promotion finish before manual sign-in once Firebase starts changing the account', async () => {
    vi.useFakeTimers()
    workspaceOpener(codeReply)
    respondToFetch(EXCHANGE_URL, completeExchange())
    let finishPromotion = () => {}
    const promotion = new Promise<void>((resolve) => {
      finishPromotion = resolve
    })
    vi.mocked(useAuthStore().loginWithCustomToken).mockImplementation(
      async (_token, _signal, onPromoting) => {
        onPromoting()
        await promotion
        return fromPartial({ user: { uid: 'uid-b' } })
      }
    )
    openFromWorkspace()

    const handoff = redeem()
    const boot = handoff.then(() => {})
    trackWorkspaceSignInBoot(boot)
    await vi.waitFor(() =>
      expect(useAuthStore().loginWithCustomToken).toHaveBeenCalled()
    )
    const manualSignIn = cancelWorkspaceSignInHandoff()
    const canStartManual = vi.fn()
    const released = manualSignIn?.then(canStartManual)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(canStartManual).not.toHaveBeenCalled()
    finishPromotion()

    await expect(handoff).resolves.toEqual({ kind: 'signed_in', uid: 'uid-b' })
    await released
    expect(canStartManual).toHaveBeenCalledOnce()
  })

  it('requires a reload when Firebase account promotion stalls', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    const workspaceSignIn = await import('./workspaceSignInHandoff')
    workspaceOpener(codeReply)
    respondToFetch(EXCHANGE_URL, completeExchange())
    let finishPromotion = () => {}
    const promotion = new Promise<void>((resolve) => {
      finishPromotion = resolve
    })
    vi.mocked(useAuthStore().loginWithCustomToken).mockImplementation(
      async (_token, _signal, onPromoting) => {
        onPromoting()
        await promotion
        return fromPartial({ user: { uid: 'uid-b' } })
      }
    )
    globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
    workspaceSignIn.captureSignInHandoff()

    const handoff = workspaceSignIn.redeemSignInHandoff(
      useAuthStore().loginWithCustomToken
    )
    workspaceSignIn.trackWorkspaceSignInBoot(handoff.then(() => {}))
    await vi.waitFor(() =>
      expect(useAuthStore().loginWithCustomToken).toHaveBeenCalled()
    )
    const canContinue = vi.fn()
    const recovery = workspaceSignIn
      .cancelWorkspaceSignInHandoff()
      ?.then(canContinue)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(canContinue).toHaveBeenCalledWith(false)
    await expect(handoff).resolves.toEqual({ kind: 'failed' })
    await recovery
    finishPromotion()
    await vi.advanceTimersByTimeAsync(0)
    await expect(workspaceSignIn.cancelWorkspaceSignInHandoff()).resolves.toBe(
      false
    )
  })

  it('offers recovery when the Firebase sign-in stalls', async () => {
    vi.useFakeTimers()
    workspaceOpener(codeReply)
    respondToFetch(EXCHANGE_URL, completeExchange())
    vi.mocked(useAuthStore().loginWithCustomToken).mockImplementation(
      () => new Promise(() => {})
    )
    openFromWorkspace()

    const recovery = expectFailedHandoff()
    await vi.waitFor(() =>
      expect(useAuthStore().loginWithCustomToken).toHaveBeenCalled()
    )
    await vi.advanceTimersByTimeAsync(10_000)
    await recovery
  })

  it('tells the user when Firebase refuses the custom token', async () => {
    workspaceOpener(codeReply)
    respondToFetch(EXCHANGE_URL, completeExchange())
    vi.mocked(useAuthStore().loginWithCustomToken).mockRejectedValue(
      new Error('auth/invalid-custom-token')
    )
    openFromWorkspace()

    await expectFailedHandoff()
  })

  it.for([
    ['network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['server', () => new Response('{}', { status: 500 })]
  ] as const)(
    'reports a %s exchange failure once',
    async ([reason, respond]) => {
      workspaceOpener(codeReply)
      respondToFetch(EXCHANGE_URL, respond)
      openFromWorkspace()

      await expectFailedHandoff()

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        new Error('Workspace sign-in code exchange failed'),
        {
          surface: 'auth',
          errorType: 'auth_workspace_handoff_exchange_failed',
          level: 'warning',
          tags: { reason }
        }
      )
    }
  )

  it('reports one warning for an exchange body timeout', async () => {
    const deadline = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
    workspaceOpener(codeReply)
    const response = completeExchange()()
    const json = vi.spyOn(response, 'json').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          deadline.signal.addEventListener('abort', () =>
            reject(deadline.signal.reason)
          )
        })
    )
    respondToFetch(EXCHANGE_URL, () => response)
    openFromWorkspace()

    const handoff = expectFailedHandoff()
    await vi.waitFor(() => expect(json).toHaveBeenCalledOnce())
    deadline.abort(new DOMException('Exchange timed out', 'TimeoutError'))
    await handoff

    expect(reportError).toHaveBeenCalledOnce()
  })

  it('keeps the account choice pending after Firebase returns a user', async () => {
    workspaceOpener(codeReply)
    respondToFetch(EXCHANGE_URL, completeExchange())
    openFromWorkspace()

    await expect(redeem()).resolves.toEqual({ kind: 'signed_in', uid: 'uid-b' })
    expect(needsWorkspaceAccountChoice()).toBe(true)
  })

  it('does not ask a Workspace tab that has already closed', async () => {
    const requests = workspaceOpener(codeReply, { closed: true })
    openFromWorkspace()

    await expectFailedHandoff()

    expect(requests).toEqual([])
    expect(globalThis.opener).toBeNull()
  })
})
