import { respondToFetch } from '@comfyorg/test-utils/fetch'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import type { useDialogService as realUseDialogService } from '@/services/dialogService'

/**
 * Every test drives a real in-memory router and the real preserved-query
 * manager: the tracker strips the code from the URL at capture time, so the
 * stash is the only carrier, and redemption fires from router.afterEach, an
 * auth watcher, and a delayed retry after a transient failure.
 *
 */

vi.mock(import('@/services/dialogService'))

let useDialogService: typeof realUseDialogService

const mockUserGetIdToken = vi.hoisted(() => vi.fn())

vi.mock(import('@/i18n'))

vi.mock(import('@/scripts/api'))

const VALID_CODE = `dlc_${'A'.repeat(43)}`
const SECOND_CODE = `dlc_${'B'.repeat(43)}`
const REDEEM_URL = '/api/auth/desktop-login-codes/redeem'
const CANCEL_URL = '/api/auth/desktop-login-codes/cancel'
const NAMESPACE = 'desktop_login'
const STORAGE_KEY = 'Comfy.PreservedQuery.desktop_login'
const RETRY_DELAY_MS = 5_000

let mockAuthStore: ReturnType<typeof useAuthStore>

function okResponse() {
  return new Response(JSON.stringify({ status: 'redeemed' }), { status: 200 })
}

function expectedFetchOptions(code: string) {
  return {
    method: 'POST',
    headers: {
      Authorization: 'Bearer firebase-id-token' as const,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ code }),
    signal: expect.any(AbortSignal),
  }
}

// The triggers fire-and-forget the redemption; a zero-length advance of the
// fake clock yields the event loop so the whole mocked promise chain settles.
async function flushRedemption() {
  await vi.advanceTimersByTimeAsync(0)
}

// vi.resetModules() also resets the preserved-query manager's in-memory map,
// so the manager must be imported alongside the module under test.
async function setup(
  routes: RouteRecordRaw[] = [
    { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
  ],
) {
  const {
    installDesktopLoginRedemption,
    desktopLoginRedemptionStatus,
    claimDesktopLoginRedemptionStatus,
  } = await import('./desktopLoginRedemption')
  const { capturePreservedQuery, getPreservedQueryParam } =
    await import('@/platform/navigation/preservedQueryManager')

  const router = createRouter({
    history: createMemoryHistory(),
    routes,
  })
  installDesktopLoginRedemption(router)

  let navigationCount = 0
  const trigger = async () => {
    await router.push(`/trigger-${navigationCount++}`)
    await flushRedemption()
  }

  return {
    router,
    trigger,
    status: desktopLoginRedemptionStatus,
    claimStatus: claimDesktopLoginRedemptionStatus,
    seedStash: (code: string) =>
      capturePreservedQuery(NAMESPACE, { desktop_login_code: code }, [
        'desktop_login_code',
      ]),
    stashedCode: () => getPreservedQueryParam(NAMESPACE, 'desktop_login_code'),
  }
}

describe('installDesktopLoginRedemption', () => {
  beforeEach(async () => {
    vi.resetModules()
    useDialogService = (await import('@/services/dialogService'))
      .useDialogService
    vi.mocked(useDialogService().confirm).mockResolvedValue(true)
    mockUserGetIdToken.mockResolvedValue('firebase-id-token')
    respondToFetch(CANCEL_URL, () => new Response(null, { status: 204 }))
    mockAuthStore = useAuthStore()
    mockAuthStore.currentUser = fromPartial({
      uid: 'user-1',
      getIdToken: mockUserGetIdToken,
    })
  })

  it('does nothing on navigation when no code is stashed', async () => {
    const { trigger } = await setup()

    await trigger()

    expect(useDialogService().confirm).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
  })

  it('redeems a stashed code once on navigation with the Firebase bearer token after approval', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    respondToFetch(REDEEM_URL, okResponse)

    await trigger()

    expect(useDialogService().confirm).toHaveBeenCalledTimes(1)
    expect(useDialogService().confirm).toHaveBeenCalledWith({
      key: 'global-desktop-login-confirm',
      type: 'explicitCancel',
      title: 'desktopLogin.confirmSummary',
      message: 'desktopLogin.confirmMessage',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      REDEEM_URL,
      expectedFetchOptions(VALID_CODE),
    )
    expect(stashedCode()).toBeUndefined()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        description: 'desktopLogin.successDetail',
        duration: 4000,
        kind: 'success',
        title: 'desktopLogin.successSummary',
      }),
    ])
  })

  it('does not fetch before the user approves the confirmation dialog', async () => {
    const { trigger, seedStash } = await setup()
    seedStash(VALID_CODE)
    let approve!: (value: boolean) => void
    vi.mocked(useDialogService().confirm).mockReturnValue(
      new Promise<boolean>((resolve) => {
        approve = resolve
      }),
    )
    respondToFetch(REDEEM_URL, okResponse)

    await trigger()
    await vi.waitFor(() =>
      expect(useDialogService().confirm).toHaveBeenCalledTimes(1),
    )
    expect(fetch).not.toHaveBeenCalled()

    approve(true)
    await flushRedemption()

    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('defers the prompt during the signed-in login handoff and redeems once after the reload', async () => {
    const { router, stashedCode } = await setup([
      {
        path: '/cloud/login',
        component: { template: '<div />' },
        meta: { defersDesktopLoginRedemption: true },
        beforeEnter: () =>
          mockAuthStore.currentUser ? { name: 'cloud-user-check' } : true,
      },
      {
        path: '/cloud/user-check',
        name: 'cloud-user-check',
        component: { template: '<div />' },
        meta: { defersDesktopLoginRedemption: true },
      },
    ])
    const { installPreservedQueryTracker } =
      await import('@/platform/navigation/preservedQueryTracker')
    installPreservedQueryTracker(router, [
      {
        namespace: NAMESPACE,
        keys: ['desktop_login_code'],
        stripAfterCapture: true,
      },
    ])
    respondToFetch(REDEEM_URL, okResponse)

    // Signed-in landing forwards to user-check; no prompt may open there.
    await router.push(`/cloud/login?desktop_login_code=${VALID_CODE}`)
    await flushRedemption()

    expect(router.currentRoute.value.name).toBe('cloud-user-check')
    expect(useDialogService().confirm).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(stashedCode()).toBe(VALID_CODE)

    // user-check hard-reloads `/`; only the sessionStorage stash survives.
    vi.resetModules()
    useDialogService = (await import('@/services/dialogService'))
      .useDialogService
    vi.mocked(useDialogService().confirm).mockResolvedValue(true)
    const reloaded = await setup()
    await reloaded.trigger()

    expect(useDialogService().confirm).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      REDEEM_URL,
      expectedFetchOptions(VALID_CODE),
    )
    expect(reloaded.stashedCode()).toBeUndefined()
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('keeps deferring when the session appears while still on a handoff route', async () => {
    const { router, seedStash, stashedCode } = await setup([
      {
        path: '/cloud/login',
        component: { template: '<div />' },
        meta: { defersDesktopLoginRedemption: true },
      },
    ])
    seedStash(VALID_CODE)
    mockAuthStore.currentUser = null

    await router.push('/cloud/login')
    await flushRedemption()
    expect(useDialogService().confirm).not.toHaveBeenCalled()

    // Signing in on the login page fires the auth watcher mid-handoff.
    mockAuthStore.currentUser = fromPartial({
      uid: 'user-1',
      getIdToken: mockUserGetIdToken,
    })
    await flushRedemption()

    expect(useDialogService().confirm).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(stashedCode()).toBe(VALID_CODE)
  })

  it('cancels the pending code once when the user clicks Cancel', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    vi.mocked(useDialogService().confirm).mockResolvedValue(false)

    await trigger()

    expect(fetch).toHaveBeenCalledWith(CANCEL_URL, {
      ...expectedFetchOptions(VALID_CODE),
      keepalive: true,
    })
    expect(stashedCode()).toBeUndefined()
    expect(useToast().toasts).toEqual([])

    seedStash(VALID_CODE)
    await trigger()

    expect(useDialogService().confirm).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(stashedCode()).toBeUndefined()
  })

  it('dismisses the dialog locally without sending a cancellation', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    vi.mocked(useDialogService().confirm).mockResolvedValue(null)

    await trigger()
    seedStash(VALID_CODE)
    await trigger()

    expect(useDialogService().confirm).toHaveBeenCalledTimes(1)
    expect(mockUserGetIdToken).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(stashedCode()).toBeUndefined()
    expect(useToast().toasts).toEqual([])
  })

  it('retries cancellation with a fresh token after a 401 without redeeming', async () => {
    const { trigger, seedStash } = await setup()
    seedStash(VALID_CODE)
    vi.mocked(useDialogService().confirm).mockResolvedValue(false)
    respondToFetch(CANCEL_URL, () => new Response(null, { status: 401 }), {
      times: 1,
    })

    await trigger()

    expect(mockUserGetIdToken).toHaveBeenLastCalledWith(true)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenLastCalledWith(CANCEL_URL, expect.anything())
    expect(useToast().toasts).toEqual([])
  })

  it('keeps the browser signed in and the code settled when cancellation cannot reach Cloud', async () => {
    const { trigger, seedStash, stashedCode, status, claimStatus } =
      await setup()
    claimStatus()
    seedStash(VALID_CODE)
    vi.mocked(useDialogService().confirm).mockResolvedValue(false)
    respondToFetch(CANCEL_URL, () => Promise.reject(new TypeError('Offline')))

    await trigger()
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(status.value).toBe('declined')
    expect(stashedCode()).toBeUndefined()
    expect(mockAuthStore.currentUser?.uid).toBe('user-1')
    expect(useToast().toasts).toEqual([])
  })

  it('asks for approval at most once per code across transient retries', async () => {
    const { trigger, seedStash } = await setup()
    seedStash(VALID_CODE)
    respondToFetch(REDEEM_URL, () => new Response(null, { status: 500 }))

    await trigger()
    expect(fetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS)

    expect(useDialogService().confirm).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('redeems a code hydrated lazily from sessionStorage', async () => {
    const { trigger } = await setup()
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ desktop_login_code: VALID_CODE }),
    )
    respondToFetch(REDEEM_URL, okResponse)

    await trigger()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      REDEEM_URL,
      expectedFetchOptions(VALID_CODE),
    )
  })

  it('does not redeem or prompt again after a successful redemption', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    respondToFetch(REDEEM_URL, okResponse)

    await trigger()
    expect(fetch).toHaveBeenCalledTimes(1)

    // A later navigation re-captures the already-redeemed code.
    seedStash(VALID_CODE)
    await trigger()

    expect(useDialogService().confirm).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(stashedCode()).toBeUndefined()
  })

  it.for([400, 403, 404, 409, 410])(
    'clears the stash, shows an error toast, and never retries on %s',
    async (status) => {
      const { trigger, seedStash, stashedCode } = await setup()
      seedStash(VALID_CODE)
      respondToFetch(REDEEM_URL, () => new Response(null, { status }))

      await trigger()

      expect(stashedCode()).toBeUndefined()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: 'desktopLogin.expiredDetail',
          duration: 6000,
          kind: 'error',
          title: 'desktopLogin.expiredSummary',
        }),
      ])
    },
  )

  it.for([401, 500])(
    'keeps the stash on %s for the scheduled retry without a toast',
    async (status) => {
      const { trigger, seedStash, stashedCode } = await setup()
      seedStash(VALID_CODE)
      respondToFetch(REDEEM_URL, () => new Response(null, { status }))

      await trigger()

      expect(fetch).toHaveBeenCalledTimes(1)
      expect(stashedCode()).toBe(VALID_CODE)
      expect(useToast().toasts).toEqual([])
    },
  )

  it('retries once by itself, then clears the stash and shows an error toast when the budget is spent', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    respondToFetch(REDEEM_URL, () => new Response(null, { status: 500 }))

    await trigger()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(stashedCode()).toBe(VALID_CODE)
    expect(useToast().toasts).toEqual([])

    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(stashedCode()).toBeUndefined()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        description: 'desktopLogin.failedDetail',
        duration: 6000,
        kind: 'error',
        title: 'desktopLogin.failedSummary',
      }),
    ])
  })

  it('forces a token refresh on the retry after a 401', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    respondToFetch(REDEEM_URL, okResponse, { times: 1 })
    respondToFetch(REDEEM_URL, () => new Response(null, { status: 401 }), {
      times: 1,
    })

    await trigger()
    expect(mockUserGetIdToken).toHaveBeenLastCalledWith(false)

    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(mockUserGetIdToken).toHaveBeenLastCalledWith(true)
    expect(stashedCode()).toBeUndefined()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'success' }),
    ])
  })

  it('passes a timeout signal and treats an aborted request as transient', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    respondToFetch(REDEEM_URL, () =>
      Promise.reject(
        new DOMException('The operation timed out.', 'TimeoutError'),
      ),
    )

    await trigger()

    expect(fetch).toHaveBeenCalledWith(
      REDEEM_URL,
      expectedFetchOptions(VALID_CODE),
    )
    expect(stashedCode()).toBe(VALID_CODE)
    expect(useToast().toasts).toEqual([])
  })

  it('treats an id token failure as transient without a toast', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    mockUserGetIdToken.mockRejectedValue(new Error('firebase unavailable'))

    await trigger()

    expect(fetch).not.toHaveBeenCalled()
    // authStore.getIdToken surfaces failures through a modal error dialog,
    // which this background flow must never trigger.
    expect(mockAuthStore.getIdToken).not.toHaveBeenCalled()
    expect(stashedCode()).toBe(VALID_CODE)
    expect(useToast().toasts).toEqual([])
  })

  it('clears the stash without a dialog or request for a malformed code', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash('not-a-desktop-login-code')

    await trigger()

    expect(useDialogService().confirm).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(stashedCode()).toBeUndefined()
  })

  it('contains an unexpected internal error instead of rejecting', async () => {
    const { trigger, seedStash } = await setup()
    seedStash(VALID_CODE)
    vi.mocked(useDialogService().confirm).mockRejectedValue(
      new Error('dialog exploded'),
    )

    await expect(trigger()).resolves.toBeUndefined()

    expect(console.error).toHaveBeenCalledWith(
      '[DesktopLoginRedemption] Redemption failed:',
      expect.any(Error),
    )
    expect(useToast().toasts).toEqual([])
  })

  it('keeps the stash while unauthenticated and redeems via the auth watcher once a session appears', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    mockAuthStore.currentUser = null
    respondToFetch(REDEEM_URL, okResponse)

    // The first completed navigation installs the watcher; without a session
    // nothing redeems and the stash is kept.
    await trigger()
    expect(useDialogService().confirm).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(stashedCode()).toBe(VALID_CODE)

    // A session appearing without any further navigation redeems via the
    // watcher.
    mockAuthStore.currentUser = fromPartial({
      uid: 'user-1',
      getIdToken: mockUserGetIdToken,
    })

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(fetch).toHaveBeenCalledWith(
      REDEEM_URL,
      expectedFetchOptions(VALID_CODE),
    )
    expect(stashedCode()).toBeUndefined()
  })

  it.for([
    ['succeeded', () => respondToFetch(REDEEM_URL, okResponse, { times: 1 })],
    [
      'was declined',
      () => vi.mocked(useDialogService().confirm).mockResolvedValueOnce(false),
    ],
  ] as const)(
    'gives a second code its own dialog and request after the first code %s',
    async ([_label, arrangeFirstOutcome]) => {
      const { trigger, seedStash, stashedCode } = await setup()
      seedStash(VALID_CODE)
      arrangeFirstOutcome()

      await trigger()
      expect(useDialogService().confirm).toHaveBeenCalledTimes(1)

      seedStash(SECOND_CODE)
      respondToFetch(REDEEM_URL, okResponse)
      await trigger()

      expect(useDialogService().confirm).toHaveBeenCalledTimes(2)
      expect(fetch).toHaveBeenLastCalledWith(
        REDEEM_URL,
        expect.objectContaining({
          body: JSON.stringify({ code: SECOND_CODE }),
        }),
      )
      expect(stashedCode()).toBeUndefined()
    },
  )

  it('gives a second code a fresh attempt budget after the first code exhausted its own', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    respondToFetch(REDEEM_URL, () => new Response(null, { status: 500 }))

    await trigger()
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(stashedCode()).toBeUndefined()

    seedStash(SECOND_CODE)
    await trigger()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(stashedCode()).toBe(SECOND_CODE)

    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS)
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(stashedCode()).toBeUndefined()
  })

  it('re-asks for approval when the account changes after approval and redeems with the new account token', async () => {
    const { trigger, seedStash, stashedCode } = await setup()
    seedStash(VALID_CODE)
    respondToFetch(REDEEM_URL, okResponse, { times: 1 })
    respondToFetch(REDEEM_URL, () => new Response(null, { status: 500 }), {
      times: 1,
    })

    // user-1 approves; the redeem fails transiently, keeping the code stashed.
    await trigger()
    expect(useDialogService().confirm).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(stashedCode()).toBe(VALID_CODE)

    // The session changes to user-2 before the retry: user-1's approval must
    // not authorize redeeming with user-2's token.
    mockAuthStore.currentUser = fromPartial({
      uid: 'user-2',
      getIdToken: vi.fn().mockResolvedValue('second-user-token'),
    })

    await vi.waitFor(() =>
      expect(useDialogService().confirm).toHaveBeenCalledTimes(2),
    )
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(fetch).toHaveBeenLastCalledWith(
      REDEEM_URL,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer second-user-token' as const,
        }),
      }),
    )
    expect(stashedCode()).toBeUndefined()
  })

  it('re-prompts and redeems under the new account when the session changes while the approval dialog is open', async () => {
    const { seedStash, stashedCode, trigger } = await setup()
    seedStash(VALID_CODE)
    let approve!: (value: boolean) => void
    vi.mocked(useDialogService().confirm).mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        approve = resolve
      }),
    )
    respondToFetch(REDEEM_URL, okResponse)

    await trigger()
    await vi.waitFor(() =>
      expect(useDialogService().confirm).toHaveBeenCalledTimes(1),
    )

    // The session swaps to user-2 while user-1's dialog is open: the stale
    // approval must not redeem, and the raced auth trigger is replayed to
    // re-prompt under user-2 without another navigation.
    const secondUser = {
      uid: 'user-2',
      getIdToken: vi.fn().mockResolvedValue('second-user-token'),
    }
    mockAuthStore.currentUser = fromPartial(secondUser)
    await flushRedemption()
    approve(true)
    await flushRedemption()

    await vi.waitFor(() =>
      expect(useDialogService().confirm).toHaveBeenCalledTimes(2),
    )
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(fetch).toHaveBeenCalledWith(
      REDEEM_URL,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer second-user-token' as const,
        }),
      }),
    )
    expect(stashedCode()).toBeUndefined()
  })

  it.for([
    ['succeeds', () => okResponse()],
    ['fails terminally', () => new Response(null, { status: 404 })],
  ] as const)(
    'processes a newer code stashed mid-flight after the older redemption %s',
    async ([_label, firstResponse]) => {
      const { trigger, seedStash, stashedCode } = await setup()
      seedStash(VALID_CODE)
      let resolveFirstFetch!: (response: Response) => void
      vi.mocked(fetch).mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveFirstFetch = resolve
        }),
      )

      await trigger()
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))

      // A second code arrives while the first redemption is in flight; it
      // must survive the first's settlement and be processed right after.
      seedStash(SECOND_CODE)
      respondToFetch(REDEEM_URL, okResponse)
      resolveFirstFetch(firstResponse())

      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
      expect(useDialogService().confirm).toHaveBeenCalledTimes(2)
      expect(fetch).toHaveBeenLastCalledWith(
        REDEEM_URL,
        expect.objectContaining({
          body: JSON.stringify({ code: SECOND_CODE }),
        }),
      )
      expect(stashedCode()).toBeUndefined()
    },
  )

  describe('desktopLoginRedemptionStatus', () => {
    it('reports awaiting_approval while the dialog is open, then redeemed on success', async () => {
      const { trigger, seedStash, status, claimStatus } = await setup()
      claimStatus()
      seedStash(VALID_CODE)
      let approve!: (value: boolean) => void
      vi.mocked(useDialogService().confirm).mockReturnValue(
        new Promise<boolean>((resolve) => {
          approve = resolve
        }),
      )
      respondToFetch(REDEEM_URL, okResponse)

      await trigger()
      await vi.waitFor(() =>
        expect(useDialogService().confirm).toHaveBeenCalledTimes(1),
      )
      expect(status.value).toBe('awaiting_approval')

      approve(true)
      await flushRedemption()

      expect(status.value).toBe('redeemed')
    })

    it('reports expired on a terminal redeem status', async () => {
      const { trigger, seedStash, status, claimStatus } = await setup()
      claimStatus()
      seedStash(VALID_CODE)
      respondToFetch(REDEEM_URL, () => new Response(null, { status: 410 }))

      await trigger()

      expect(status.value).toBe('expired')
    })

    it('reports declined when the user declines the dialog', async () => {
      const { trigger, seedStash, status, claimStatus } = await setup()
      claimStatus()
      seedStash(VALID_CODE)
      vi.mocked(useDialogService().confirm).mockResolvedValue(false)

      await trigger()

      expect(status.value).toBe('declined')
    })

    it('reports failed once the retry budget is spent', async () => {
      const { trigger, seedStash, status, claimStatus } = await setup()
      claimStatus()
      seedStash(VALID_CODE)
      respondToFetch(REDEEM_URL, () => new Response(null, { status: 500 }))

      await trigger()
      expect(status.value).toBe('redeeming')

      await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS)

      expect(status.value).toBe('failed')
    })

    it('reports failed and drops the code when the approval dialog throws', async () => {
      const { trigger, seedStash, status, stashedCode, claimStatus } =
        await setup()
      claimStatus()
      seedStash(VALID_CODE)
      vi.mocked(useDialogService().confirm).mockRejectedValue(
        new Error('dialog exploded'),
      )

      await trigger()

      expect(status.value).toBe('failed')
      expect(stashedCode()).toBeUndefined()
    })

    it('keeps no outcome reached while no approval page is showing', async () => {
      const { trigger, seedStash, status } = await setup()
      seedStash(VALID_CODE)
      respondToFetch(REDEEM_URL, () => new Response(null, { status: 410 }))

      await trigger()

      expect(status.value).toBe('idle')
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ title: 'desktopLogin.expiredSummary' }),
      ])
    })

    it('keeps an outcome reached on the approval route before its page claims it', async () => {
      const { router, seedStash, status } = await setup([
        { path: '/', component: { template: '<div />' } },
        {
          path: '/cloud/desktop-login',
          name: 'cloud-desktop-login',
          component: { template: '<div />' },
        },
      ])
      seedStash(VALID_CODE)
      respondToFetch(REDEEM_URL, () => new Response(null, { status: 410 }))

      await router.push('/cloud/desktop-login')
      await flushRedemption()

      expect(status.value).toBe('expired')
    })
  })

  describe('reloading the approval page', () => {
    async function settleOnApprovalPageThenReload({ leave = false } = {}) {
      const { trigger, seedStash, claimStatus } = await setup()
      claimStatus()
      seedStash(VALID_CODE)
      respondToFetch(REDEEM_URL, okResponse)
      await trigger()
      if (leave) {
        const { releaseDesktopLoginRedemptionStatus } =
          await import('./desktopLoginRedemption')
        releaseDesktopLoginRedemptionStatus()
      }
      vi.resetModules()
      return await import('./desktopLoginRedemption')
    }

    it('shows the outcome the page already showed', async () => {
      const reloaded = await settleOnApprovalPageThenReload()

      reloaded.claimDesktopLoginRedemptionStatus()

      expect(reloaded.hasPendingDesktopLoginCode()).toBe(false)
      expect(reloaded.restoreShownDesktopLoginRedemptionStatus()).toBe(true)
      expect(reloaded.desktopLoginRedemptionStatus.value).toBe('redeemed')
    })

    it('has nothing to show once the tab left the page', async () => {
      const reloaded = await settleOnApprovalPageThenReload({ leave: true })

      expect(reloaded.restoreShownDesktopLoginRedemptionStatus()).toBe(false)
      expect(reloaded.desktopLoginRedemptionStatus.value).toBe('idle')
    })

    it('has nothing to show after the outcome is 15 minutes old', async () => {
      const reloaded = await settleOnApprovalPageThenReload()

      vi.advanceTimersByTime(15 * 60_000 + 1)

      expect(reloaded.restoreShownDesktopLoginRedemptionStatus()).toBe(false)
      expect(reloaded.desktopLoginRedemptionStatus.value).toBe('idle')
    })

    it('does not keep an outcome no approval page showed', async () => {
      const { trigger, seedStash } = await setup()
      seedStash(VALID_CODE)
      respondToFetch(REDEEM_URL, okResponse)
      await trigger()
      vi.resetModules()
      const reloaded = await import('./desktopLoginRedemption')

      expect(reloaded.restoreShownDesktopLoginRedemptionStatus()).toBe(false)
    })
  })

  it('coalesces concurrent triggers into one dialog and one request', async () => {
    const { router, seedStash } = await setup()
    seedStash(VALID_CODE)
    let approve!: (value: boolean) => void
    vi.mocked(useDialogService().confirm).mockReturnValue(
      new Promise<boolean>((resolve) => {
        approve = resolve
      }),
    )
    respondToFetch(REDEEM_URL, okResponse)

    await router.push('/burst-1')
    await router.push('/burst-2')
    await vi.waitFor(() =>
      expect(useDialogService().confirm).toHaveBeenCalledTimes(1),
    )

    approve(true)
    await flushRedemption()

    expect(useDialogService().confirm).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
vi.mock(import('firebase/auth'))
