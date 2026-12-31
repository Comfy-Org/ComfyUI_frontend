import type { BillingOpStatusResponse } from '@comfyorg/billing-core'
import { useTelemetry } from '@comfyorg/telemetry'
import { assert, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { onBillingRefresh } from '@/platform/billing/billingRefresh'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useWorkspaceBillingStateStore } from '@/platform/billing/stores/workspaceBillingStateStore'
import {
  bindOperationToCheckoutJourney,
  clearCheckoutJourney,
  getActiveCheckoutJourney,
  resolveCheckoutJourney,
} from '@/platform/billing/utils/checkoutJourney'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

const mockDistributionTypes = vi.hoisted(() => ({ isCloud: true }))

vi.mock(import('@/platform/distribution/types'), () => mockDistributionTypes)

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

const mockReportError = vi.hoisted(() => vi.fn())

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

vi.mock(import('@/platform/billing/api/billingApi'))

vi.mock(import('@/i18n'))

vi.mock(import('@/platform/settings/composables/useSettingsDialog'))

vi.mock(import('@comfyorg/telemetry'))

import { billingApi } from '@/platform/billing/api/billingApi'

import { useBillingOperationStore } from './billingOperationStore'

const refreshed = vi.fn()

beforeEach(() => {
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
  sessionStorage.clear()
  clearCheckoutJourney()
  return onBillingRefresh(refreshed)
})

beforeEach(() => {
  vi.mocked(useWorkspaceBillingStateStore().updateSummary).mockImplementation(
    () => {},
  )
})

describe('billingOperationStore', () => {
  beforeEach(() => {
    mockDistributionTypes.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-1',
    })
  })

  it.for([
    ['subscription', 'succeeded'],
    ['subscription', 'failed'],
    ['topup', 'succeeded'],
    ['topup', 'failed'],
  ] as const)(
    'records %s completion only after the backend reports %s',
    async ([type, status]) => {
      const trackBillingEvent = vi.mocked(useTelemetry()?.trackBillingEvent)
      const pending: BillingOpStatusResponse = {
        id: 'op-completion',
        status: 'pending',
        authentication_state: 'succeeded',
        started_at: new Date().toISOString(),
      }
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(pending)
      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-completion', type, {
        attemptStartedAt: Date.now(),
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(store.getOperation('op-completion')?.status).toBe('pending')
      expect(trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'succeeded' }),
      )

      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        ...pending,
        status,
      })
      await vi.advanceTimersByTimeAsync(2_000)
      expect((await terminal).status).toBe(status)
      const operation =
        type === 'subscription' ? 'subscription_checkout' : 'topup'
      expect(trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation,
          stage: status,
          outcome: status === 'succeeded' ? 'success' : 'failure',
          billing_op_id: 'op-completion',
        }),
      )
      const terminalEvents = trackBillingEvent?.mock.calls.filter(
        ([event]) => event.operation === operation && event.stage === status,
      )
      expect(terminalEvents).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(4_000)
      expect(
        trackBillingEvent?.mock.calls.filter(
          ([event]) => event.operation === operation && event.stage === status,
        ),
      ).toHaveLength(1)
    },
  )

  it.for([
    {
      name: 'a resumed subscription succeeds',
      type: 'subscription',
      metadata: undefined,
      polled: 'succeeded',
      waitMs: 2_000,
      expected: [
        { operation: 'operation', stage: 'started', billing_client: 'legacy' },
        {
          operation: 'operation',
          stage: 'succeeded',
          billing_client: 'legacy',
        },
      ],
    },
    {
      name: 'a top-up fails',
      type: 'topup',
      metadata: { attemptStartedAt: 0 },
      polled: 'failed',
      waitMs: 2_000,
      expected: [
        { operation: 'operation', stage: 'failed', billing_client: 'legacy' },
        { operation: 'topup', stage: 'failed', billing_client: 'legacy' },
      ],
    },
    {
      name: 'a downgrade to personal needs reconciliation',
      type: 'subscription',
      metadata: {
        attemptStartedAt: 0,
        downgradeToPersonal: {
          memberRemovalCount: 1,
          memberRemovalFailures: 0,
          targetTier: 'creator',
          startedAt: 0,
        },
      },
      polled: 'reconciliation_needed',
      waitMs: 2_000,
      expected: [
        { operation: 'operation', stage: 'failed', billing_client: 'legacy' },
        {
          operation: 'subscription_checkout',
          stage: 'failed',
          billing_client: 'legacy',
        },
        {
          operation: 'downgrade_to_personal',
          stage: 'failed',
          billing_client: 'legacy',
        },
      ],
    },
    {
      name: 'a subscription checkout times out',
      type: 'subscription',
      metadata: { attemptStartedAt: 0 },
      polled: 'pending',
      waitMs: 121_000,
      expected: [
        { operation: 'operation', stage: 'timeout', billing_client: 'legacy' },
        {
          operation: 'subscription_checkout',
          stage: 'failed',
          billing_client: 'legacy',
        },
      ],
    },
  ] as const)(
    'names the legacy client on every event it reports when $name',
    async ({ type, metadata, polled, waitMs, expected }) => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-legacy',
        status: polled,
        started_at: new Date().toISOString(),
      })

      void useBillingOperationStore().startOperation(
        'op-legacy',
        type,
        metadata,
      )
      await vi.advanceTimersByTimeAsync(waitMs)
      await vi.runAllTimersAsync()

      expect(
        vi
          .mocked(useTelemetry()?.trackBillingEvent)
          ?.mock.calls.map(([{ operation, stage, billing_client }]) => ({
            operation,
            stage,
            billing_client,
          })),
      ).toEqual(expected)
    },
  )

  describe('startOperation', () => {
    it('creates a pending operation', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      expect(store.operations.size).toBe(1)
      const operation = store.getOperation('op-1')
      expect(operation).toBeDefined()
      expect(operation?.status).toBe('pending')
      expect(operation?.type).toBe('subscription')
      expect(store.hasPendingOperations).toBe(true)
    })

    // This API-to-store hop is what activates the recovery prompt. The checkout
    // tests take an operation that already has a phase, so only these fail if
    // the propagation is dropped.
    async function pollPhase(
      served?: 'awaiting_payment_method' | 'awaiting_invoice_payment',
      type: 'subscription' | 'topup' = 'subscription',
    ) {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-phase',
        status: 'pending',
        started_at: new Date().toISOString(),
        ...(served ? { phase: served } : {}),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-phase', type)
      await vi.waitFor(() =>
        expect(billingApi.getBillingOpStatus).toHaveBeenCalledWith('op-phase'),
      )
      return store
    }

    it('exposes checkout recovery after polling without an action URL', async () => {
      const store = await pollPhase('awaiting_payment_method')

      await vi.waitFor(() =>
        expect(store.subscriptionActionOperation).toMatchObject({
          opId: 'op-phase',
          phase: 'awaiting_payment_method',
          actionUrl: null,
        }),
      )
    })

    it('withdraws the processing toast once the poll finds the checkout parked on a payment method, and stays quiet', async () => {
      await pollPhase('awaiting_payment_method')
      const processing = vi.mocked(useToast().loading).mock.results[0].value

      await vi.waitFor(() =>
        expect(useToast().dismiss).toHaveBeenCalledWith(processing),
      )

      await vi.advanceTimersByTimeAsync(31_000)
      expect(useToast().loading).toHaveBeenCalledOnce()
    })

    it('exposes an invoice phase without an action URL as needing the customer', async () => {
      const store = await pollPhase('awaiting_invoice_payment')

      await vi.waitFor(() =>
        expect(store.subscriptionActionOperation).toMatchObject({
          opId: 'op-phase',
          phase: 'awaiting_invoice_payment',
          actionUrl: null,
        }),
      )
    })

    // Nothing else tells the dialog this operation is blocked on the customer,
    // so without it the purchase stays locked behind a button that never
    // resolves for as long as the server holds the invoice open.
    it('exposes a top-up parked on an invoice without an action URL', async () => {
      const store = await pollPhase('awaiting_invoice_payment', 'topup')

      await vi.waitFor(() =>
        expect(store.topupActionOperation).toMatchObject({
          opId: 'op-phase',
          phase: 'awaiting_invoice_payment',
          actionUrl: null,
        }),
      )
    })

    it('leaves the phase null when the server reports none', async () => {
      const store = await pollPhase()

      await vi.waitFor(() =>
        expect(store.getOperation('op-phase')?.phase).toBeNull(),
      )
    })

    it('exposes a validated recovered action before the first poll completes', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockReturnValue(
        new Promise(() => {}),
      )

      const store = useBillingOperationStore()
      void store.startOperation(
        'op-recovered',
        'subscription',
        undefined,
        'https://invoice.stripe.com/sensitive-token',
      )

      expect(store.subscriptionActionOperation).toMatchObject({
        opId: 'op-recovered',
        actionUrl: 'https://invoice.stripe.com/sensitive-token',
        authenticationRequiredSeen: true,
      })
    })

    it('rejects an insecure recovered action URL', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockReturnValue(
        new Promise(() => {}),
      )

      const store = useBillingOperationStore()
      void store.startOperation(
        'op-recovered',
        'subscription',
        undefined,
        'http://invoice.stripe.com/sensitive-token',
      )

      expect(store.getOperation('op-recovered')).toMatchObject({
        actionUrl: null,
        authenticationRequiredSeen: false,
      })
      expect(store.subscriptionActionOperation).toBeUndefined()
    })

    it('does not create duplicate operations', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      void store.startOperation('op-1', 'topup')

      expect(store.operations.size).toBe(1)
      expect(store.getOperation('op-1')?.type).toBe('subscription')
    })

    it('returns the in-flight terminal promise for duplicate starts', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const first = store.startOperation('op-1', 'cancel')
      const second = store.startOperation('op-1', 'cancel')

      await vi.advanceTimersByTimeAsync(0)

      const [firstOutcome, secondOutcome] = await Promise.all([first, second])
      expect(firstOutcome.status).toBe('succeeded')
      expect(secondOutcome.status).toBe('succeeded')

      const afterTerminal = await store.startOperation('op-1', 'cancel')
      expect(afterTerminal.status).toBe('succeeded')
    })

    it('shows immediate processing toast for subscription operations', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      expect(useToast().loading).toHaveBeenCalledWith(
        'billingOperation.subscriptionProcessing',
      )
    })

    it('shows immediate processing toast for topup operations', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      expect(useToast().loading).toHaveBeenCalledWith(
        'billingOperation.topupProcessing',
      )
    })

    describe('the verification toast', () => {
      const actionUrl = 'https://verify.example/sensitive-token'

      function pending(id: string, withUrl: boolean): BillingOpStatusResponse {
        return {
          id,
          status: 'pending',
          started_at: new Date().toISOString(),
          ...(withUrl ? { action_url: actionUrl } : {}),
        }
      }

      afterEach(() => {
        useBillingOperationStore().clearOperation('op-1')
        useBillingOperationStore().clearOperation('op-2')
      })

      describe('with a checkout link from the subscribe response', () => {
        const checkoutUrl = 'https://checkout.example/add-card'

        function pendingPhase(
          phase: 'awaiting_payment_method' | 'in_progress',
          withUrl = false,
        ): BillingOpStatusResponse {
          return {
            ...pending('op-1', withUrl),
            phase,
          }
        }

        it('keeps the link and the action toast when polls omit action_url', async () => {
          vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
            pendingPhase('awaiting_payment_method'),
          )
          const store = useBillingOperationStore()
          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: checkoutUrl,
          })

          await vi.advanceTimersByTimeAsync(0)
          await vi.advanceTimersByTimeAsync(31_000)

          expect(store.getOperation('op-1')?.actionUrl).toBe(checkoutUrl)
          expect(useToast().toasts).toEqual([
            expect.objectContaining({
              kind: 'warning',
              title: 'billingOperation.subscriptionActionRequired',
            }),
          ])
        })

        it('shows the 3DS link once a poll serves it and does not bring the checkout link back', async () => {
          vi.mocked(billingApi.getBillingOpStatus)
            .mockResolvedValueOnce(pendingPhase('awaiting_payment_method'))
            .mockResolvedValueOnce(pendingPhase('in_progress', true))
            .mockResolvedValue(pendingPhase('awaiting_payment_method'))
          const store = useBillingOperationStore()
          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: checkoutUrl,
          })

          await vi.advanceTimersByTimeAsync(0)
          await vi.advanceTimersByTimeAsync(31_000)
          expect(store.getOperation('op-1')?.actionUrl).toBe(actionUrl)

          await vi.advanceTimersByTimeAsync(31_000)
          expect(store.getOperation('op-1')).toMatchObject({
            actionUrl: null,
            paymentMethodUrl: null,
          })
        })

        it('drops the link once the server reports the operation moved on', async () => {
          vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
            pendingPhase('in_progress'),
          )
          const store = useBillingOperationStore()
          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: checkoutUrl,
          })

          await vi.advanceTimersByTimeAsync(0)

          expect(store.getOperation('op-1')).toMatchObject({
            actionUrl: null,
            paymentMethodUrl: null,
          })
        })

        it('does not keep a 3DS link from a resumed operation as a checkout link', async () => {
          vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
            pendingPhase('awaiting_payment_method'),
          )
          const store = useBillingOperationStore()
          void store.startOperation(
            'op-1',
            'subscription',
            { resumed: true },
            actionUrl,
          )

          expect(store.getOperation('op-1')).toMatchObject({
            actionUrl,
            paymentMethodUrl: null,
          })
          await vi.advanceTimersByTimeAsync(0)

          expect(store.getOperation('op-1')?.actionUrl).toBeNull()
        })

        it('refreshes the link when the same operation is started again', async () => {
          vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
            pendingPhase('awaiting_payment_method'),
          )
          const store = useBillingOperationStore()
          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: checkoutUrl,
          })
          await vi.advanceTimersByTimeAsync(0)

          const renewedUrl = 'https://checkout.example/add-card-2'
          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: renewedUrl,
          })
          await vi.advanceTimersByTimeAsync(31_000)

          expect(store.getOperation('op-1')).toMatchObject({
            actionUrl: renewedUrl,
            paymentMethodUrl: renewedUrl,
          })
        })

        it('keeps polling when the link is adopted while a read is in flight', async () => {
          let resolveRead: (value: BillingOpStatusResponse) => void = () => {}
          vi.mocked(billingApi.getBillingOpStatus)
            .mockReturnValueOnce(
              new Promise<BillingOpStatusResponse>((resolve) => {
                resolveRead = resolve
              }),
            )
            .mockResolvedValue(pendingPhase('awaiting_payment_method'))
          const store = useBillingOperationStore()
          const terminal = store.startOperation('op-1', 'subscription', {
            resumed: true,
          })

          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: checkoutUrl,
          })
          resolveRead(pendingPhase('awaiting_payment_method'))
          await vi.advanceTimersByTimeAsync(0)

          expect(store.getOperation('op-1')?.actionUrl).toBe(checkoutUrl)

          vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
            id: 'op-1',
            status: 'succeeded',
            started_at: new Date().toISOString(),
            completed_at: new Date().toISOString(),
          })
          await vi.advanceTimersByTimeAsync(31_000)

          expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(2)
          await expect(terminal).resolves.toMatchObject({
            status: 'succeeded',
          })
        })

        it('settles on a succeeded read requested before the link was adopted', async () => {
          let resolveRead: (value: BillingOpStatusResponse) => void = () => {}
          vi.mocked(billingApi.getBillingOpStatus).mockReturnValueOnce(
            new Promise<BillingOpStatusResponse>((resolve) => {
              resolveRead = resolve
            }),
          )
          const store = useBillingOperationStore()
          const terminal = store.startOperation('op-1', 'subscription', {
            resumed: true,
          })

          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: checkoutUrl,
          })
          resolveRead({
            id: 'op-1',
            status: 'succeeded',
            started_at: new Date().toISOString(),
            completed_at: new Date().toISOString(),
          })

          await expect(terminal).resolves.toMatchObject({
            status: 'succeeded',
            actionUrl: null,
            paymentMethodUrl: null,
          })
          expect(billingApi.getBillingOpStatus).toHaveBeenCalledOnce()
        })

        it.for([
          ['no phase', { id: 'op-1', status: 'pending' }, null],
          [
            'in_progress',
            { id: 'op-1', status: 'pending', phase: 'in_progress' },
            'in_progress',
          ],
        ] as const)(
          'drops the adopted link when a read requested before adoption reports %s',
          async ([, read, phase]) => {
            let resolveRead: (value: BillingOpStatusResponse) => void = () => {}
            vi.mocked(billingApi.getBillingOpStatus).mockReturnValueOnce(
              new Promise<BillingOpStatusResponse>((resolve) => {
                resolveRead = resolve
              }),
            )
            const store = useBillingOperationStore()
            void store.startOperation('op-1', 'subscription', {
              resumed: true,
            })

            void store.startOperation('op-1', 'subscription', {
              paymentMethodUrl: checkoutUrl,
            })
            resolveRead({ ...read, started_at: new Date().toISOString() })
            await vi.advanceTimersByTimeAsync(0)

            expect(store.getOperation('op-1')).toMatchObject({
              phase,
              actionUrl: null,
              paymentMethodUrl: null,
            })
          },
        )

        it('does not keep the link when the poll reports no phase', async () => {
          vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
            pending('op-1', false),
          )
          const store = useBillingOperationStore()
          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: checkoutUrl,
          })

          await vi.advanceTimersByTimeAsync(0)

          expect(store.getOperation('op-1')).toMatchObject({
            actionUrl: null,
            paymentMethodUrl: null,
          })
        })

        it('clears the link when the operation settles', async () => {
          vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
            id: 'op-1',
            status: 'succeeded',
            started_at: new Date().toISOString(),
            completed_at: new Date().toISOString(),
          })
          const store = useBillingOperationStore()
          void store.startOperation('op-1', 'subscription', {
            paymentMethodUrl: checkoutUrl,
          })

          await vi.advanceTimersByTimeAsync(0)

          expect(store.getOperation('op-1')).toMatchObject({
            status: 'succeeded',
            actionUrl: null,
            paymentMethodUrl: null,
          })
        })
      })

      it('does not bring back a verification toast the customer closed, and still announces the next operation', async () => {
        vi.mocked(billingApi.getBillingOpStatus)
          .mockResolvedValueOnce(pending('op-1', true))
          .mockResolvedValue(pending('op-1', false))
        const store = useBillingOperationStore()
        void store.startOperation('op-1', 'subscription', undefined, actionUrl)
        await vi.advanceTimersByTimeAsync(0)

        const shown = vi.mocked(useToast().warning).mock.results[0].value
        useToast().close(shown)
        await vi.advanceTimersByTimeAsync(31_000)

        expect(store.getOperation('op-1')?.actionUrl).toBeNull()
        expect(useToast().loading).not.toHaveBeenCalled()
        expect(useToast().warning).toHaveBeenCalledOnce()

        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
          pending('op-2', false),
        )
        void store.startOperation('op-2', 'subscription')
        await vi.advanceTimersByTimeAsync(0)

        expect(useToast().loading).toHaveBeenCalledOnce()
      })

      it('does not treat a teardown of all toasts as the customer closing one', async () => {
        vi.mocked(billingApi.getBillingOpStatus)
          .mockResolvedValueOnce(pending('op-1', true))
          .mockResolvedValue(pending('op-1', false))
        const store = useBillingOperationStore()
        void store.startOperation('op-1', 'subscription', undefined, actionUrl)
        await vi.advanceTimersByTimeAsync(0)

        useToast().dismissAll()
        await vi.advanceTimersByTimeAsync(31_000)

        expect(useToast().loading).toHaveBeenCalledOnce()
      })

      it('still shows the verification prompt after the customer closed the processing toast', async () => {
        vi.mocked(billingApi.getBillingOpStatus)
          .mockResolvedValueOnce(pending('op-1', false))
          .mockResolvedValue(pending('op-1', true))
        const store = useBillingOperationStore()
        void store.startOperation('op-1', 'subscription')
        const processing = vi.mocked(useToast().loading).mock.results[0].value
        useToast().close(processing)

        await vi.advanceTimersByTimeAsync(5_000)

        expect(useToast().toasts).toEqual([
          expect.objectContaining({
            kind: 'warning',
            title: 'billingOperation.subscriptionActionRequired',
          }),
        ])
      })
    })

    describe('a resumed operation', () => {
      afterEach(() => {
        useBillingOperationStore().clearOperation('op-resumed')
      })

      function serveFirstRead() {
        let serve: (status: BillingOpStatusResponse) => void = () => {}
        vi.mocked(billingApi.getBillingOpStatus).mockReturnValueOnce(
          new Promise((resolve) => {
            serve = resolve
          }),
        )
        return (phase?: 'in_progress' | 'awaiting_payment_method') => {
          const status: BillingOpStatusResponse = {
            id: 'op-resumed',
            status: 'pending',
            started_at: new Date().toISOString(),
            ...(phase ? { phase } : {}),
          }
          vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(status)
          serve(status)
        }
      }

      it('announces nothing for a checkout parked on a payment method', async () => {
        const serve = serveFirstRead()
        const store = useBillingOperationStore()
        void store.startOperation('op-resumed', 'subscription', {
          resumed: true,
        })

        expect(useToast().toasts).toEqual([])
        serve('awaiting_payment_method')
        await vi.advanceTimersByTimeAsync(31_000)

        expect(useToast().toasts).toEqual([])
      })

      it.for([['in_progress'], [undefined]] as const)(
        'announces processing once its first read (phase %s) shows it in flight',
        async ([phase]) => {
          const serve = serveFirstRead()
          const store = useBillingOperationStore()
          void store.startOperation('op-resumed', 'subscription', {
            resumed: true,
          })

          expect(useToast().toasts).toEqual([])
          serve(phase)
          await vi.advanceTimersByTimeAsync(0)

          expect(useToast().loading).toHaveBeenCalledOnce()
          expect(useToast().loading).toHaveBeenCalledWith(
            'billingOperation.subscriptionProcessing',
          )
        },
      )

      it('announces a served verification link at once', async () => {
        const serve = serveFirstRead()
        const store = useBillingOperationStore()
        void store.startOperation(
          'op-resumed',
          'subscription',
          { resumed: true },
          'https://invoice.stripe.com/sensitive-token',
        )

        expect(useToast().warning).toHaveBeenCalledWith(
          'billingOperation.subscriptionActionRequired',
        )
        serve('in_progress')
        await vi.advanceTimersByTimeAsync(0)
      })
    })
  })

  describe('polling success', () => {
    function seedJourney(boundOpId: string) {
      resolveCheckoutJourney({
        actorUid: 'user-1',
        workspaceId: 'workspace-1',
        entryFlow: 'initial_subscription',
        entrySource: 'pricing',
        assignment: { status: 'resolved', arm: 'treatment' },
      })
      bindOperationToCheckoutJourney(boundOpId)
    }

    it('clears the checkout journey bound to a succeeding operation', async () => {
      seedJourney('op-1')
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      expect(getActiveCheckoutJourney()).toBeNull()
    })

    it.for([
      { outcome: 'failed', status: 'failed' as const },
      { outcome: 'timeout', status: 'pending' as const },
    ])(
      'retains the checkout journey when the bound operation ends in $outcome',
      async ({ status }) => {
        seedJourney('op-1')
        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          id: 'op-1',
          status,
          started_at: new Date().toISOString(),
        })

        const store = useBillingOperationStore()
        void store.startOperation('op-1', 'subscription')
        await vi.advanceTimersByTimeAsync(5 * 60_000 + 8001)

        // Only success ends a journey; a retry must stay on the same one.
        expect(getActiveCheckoutJourney()?.billing_op_id).toBe('op-1')
      },
    )

    it('preserves a checkout journey bound to a different operation', async () => {
      seedJourney('op-other')
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      expect(getActiveCheckoutJourney()?.billing_op_id).toBe('op-other')
    })

    it('emits only the generic lifecycle for a recovered subscription operation', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-recovered',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-recovered', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      expect(vi.mocked(useTelemetry()?.trackBillingEvent)?.mock.calls).toEqual([
        [
          {
            operation: 'operation',
            billing_client: 'legacy',
            stage: 'started',
            outcome: 'pending',
            operation_type: 'subscription',
          },
        ],
        [
          {
            operation: 'operation',
            billing_client: 'legacy',
            stage: 'succeeded',
            outcome: 'success',
            billing_op_id: 'op-recovered',
            operation_type: 'subscription',
            tier: undefined,
            cycle: undefined,
            checkout_type: undefined,
            payment_intent_source: undefined,
            duration_ms: 0,
          },
        ],
      ])
    })

    it.for([
      {
        name: 'a recovered subscription that succeeds',
        type: 'subscription',
        entryFlow: 'initial_subscription',
        status: 'succeeded',
      },
      {
        name: 'a recovered top-up that fails',
        type: 'topup',
        entryFlow: 'topup',
        status: 'failed',
      },
    ] as const)(
      'reports the source of the bound journey on the terminal of $name',
      async ({ type, entryFlow, status }) => {
        resolveCheckoutJourney({
          actorUid: 'user-1',
          workspaceId: 'workspace-1',
          entryFlow,
          entrySource: 'pricing',
          paymentIntentSource: 'upgrade_to_add_credits',
          assignment: { status: 'resolved', arm: 'treatment' },
        })
        bindOperationToCheckoutJourney('op-recovered')
        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          id: 'op-recovered',
          status,
          started_at: new Date().toISOString(),
        })

        const store = useBillingOperationStore()
        void store.startOperation('op-recovered', type)
        await vi.advanceTimersByTimeAsync(0)

        expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            operation: 'operation',
            stage: status,
            billing_op_id: 'op-recovered',
            payment_intent_source: 'upgrade_to_add_credits',
          }),
        )
      },
    )

    it('closes both terminal streams for an initiated subscription operation', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-initiated',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-initiated', 'subscription', {
        tier: 'creator',
        cycle: 'monthly',
        checkoutType: 'new',
        attemptStartedAt: Date.now(),
      })

      await vi.advanceTimersByTimeAsync(0)

      expect(vi.mocked(useTelemetry()?.trackBillingEvent)?.mock.calls).toEqual([
        [
          {
            operation: 'operation',
            billing_client: 'legacy',
            stage: 'succeeded',
            outcome: 'success',
            billing_op_id: 'op-initiated',
            operation_type: 'subscription',
            tier: 'creator',
            cycle: 'monthly',
            checkout_type: 'new',
            payment_intent_source: undefined,
            duration_ms: 0,
          },
        ],
        [
          {
            operation: 'subscription_checkout',
            billing_client: 'legacy',
            stage: 'succeeded',
            outcome: 'success',
            tier: 'creator',
            cycle: 'monthly',
            checkout_type: 'new',
            payment_intent_source: undefined,
            billing_op_id: 'op-initiated',
            duration_ms: 0,
          },
        ],
      ])
    })

    it('updates status and shows toast on success', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      })
      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      const operation = store.getOperation('op-1')
      expect(operation?.status).toBe('succeeded')
      expect(store.hasPendingOperations).toBe(false)
      expect(useBillingCapabilities().refresh).toHaveBeenCalledOnce()

      expect(refreshed.mock.calls).toEqual([['subscription']])

      expect(useToast().success).toHaveBeenCalledWith(
        'billingOperation.subscriptionSuccess',
        { duration: 5000 },
      )
    })

    it('leaves the checkout dialog open on subscription success', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      expect(useDialogStore().closeDialog).not.toHaveBeenCalledWith({
        key: 'subscription-required',
      })
      expect(useSettingsDialog().show).not.toHaveBeenCalled()
    })

    it('closes the top-up dialog and opens settings on topup success', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
        key: 'top-up-credits',
      })
      expect(useSettingsDialog().show).toHaveBeenCalledWith('workspace')
    })

    it('opens Credits settings after a polled local topup succeeds', async () => {
      mockDistributionTypes.isCloud = false
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(useSettingsDialog().show).toHaveBeenCalledWith('credits')
    })

    it('fires purchase telemetry on subscription success', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription', {
        attemptStartedAt: Date.now(),
      })

      await vi.advanceTimersByTimeAsync(0)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'subscription_checkout',
        billing_client: 'legacy',
        stage: 'succeeded',
        outcome: 'success',
        tier: undefined,
        cycle: undefined,
        checkout_type: undefined,
        payment_intent_source: undefined,
        billing_op_id: 'op-1',
        duration_ms: expect.any(Number),
      })
    })

    it('also fires the generic subscription-success event for non-canonical providers', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription', {
        tier: 'creator',
        cycle: 'yearly',
        checkoutType: 'new',
        attemptStartedAt: Date.now(),
      })

      await vi.advanceTimersByTimeAsync(0)

      expect(
        useTelemetry()?.trackMonthlySubscriptionSucceeded,
      ).toHaveBeenCalledWith({
        tier: 'creator',
        cycle: 'yearly',
        checkout_type: 'new',
        payment_intent_source: undefined,
        billing_op_id: 'op-1',
      })
    })

    it('does not fire the generic subscription-success event for topup or cancel', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(
        useTelemetry()?.trackMonthlySubscriptionSucceeded,
      ).not.toHaveBeenCalled()
    })

    it('does not fire the generic subscription-success event for a downgrade-to-personal success', async () => {
      // A downgrade is churn, not a conversion — trackMonthlySubscriptionSucceeded
      // drives a GA4 "subscription succeeded" conversion goal, so it must not
      // fire here even though downgrades share the 'subscription' op type.
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-downgrade',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-downgrade', 'subscription', {
        tier: 'creator',
        cycle: 'monthly',
        checkoutType: 'change',
        downgradeToPersonal: {
          memberRemovalCount: 1,
          memberRemovalFailures: 0,
          targetTier: 'creator',
          startedAt: Date.now(),
        },
      })

      await vi.advanceTimersByTimeAsync(0)

      expect(
        useTelemetry()?.trackMonthlySubscriptionSucceeded,
      ).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'downgrade_to_personal' }),
      )
    })

    it('emits downgrade success only after the billing operation succeeds', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-downgrade',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-downgrade', 'subscription', {
        tier: 'creator',
        cycle: 'monthly',
        checkoutType: 'change',
        attemptStartedAt: Date.now(),
        downgradeToPersonal: {
          memberRemovalCount: 2,
          memberRemovalFailures: 0,
          targetTier: 'creator',
          startedAt: Date.now(),
        },
      })

      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(0)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'downgrade_to_personal',
        billing_client: 'legacy',
        stage: 'succeeded',
        outcome: 'success',
        member_removal_count: 2,
        member_removal_failures: 0,
        target_tier: 'creator',
        duration_ms: expect.any(Number),
      })
    })

    it('fires canonical topup success telemetry', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup', {
        attemptStartedAt: Date.now(),
      })

      await vi.advanceTimersByTimeAsync(0)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'topup',
        billing_client: 'legacy',
        stage: 'succeeded',
        outcome: 'success',
        billing_op_id: 'op-1',
        duration_ms: expect.any(Number),
      })
    })

    it('carries the payment intent source onto canonical topup success telemetry', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup', {
        attemptStartedAt: Date.now(),
        paymentIntentSource: 'agent_paywall',
      })

      await vi.advanceTimersByTimeAsync(0)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'topup',
        billing_client: 'legacy',
        stage: 'succeeded',
        outcome: 'success',
        billing_op_id: 'op-1',
        payment_intent_source: 'agent_paywall',
        duration_ms: expect.any(Number),
      })
    })

    // Parity with .failed/.timeout, which fire for all three types: a
    // succeeded/(succeeded+failed) ratio reads a permanent 0% for any type
    // missing from the numerator.
    it.for(['subscription', 'topup', 'cancel'] as const)(
      'fires billing.operation.succeeded for a %s operation',
      async (type) => {
        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          id: 'op-1',
          status: 'succeeded',
          started_at: new Date().toISOString(),
        })

        const store = useBillingOperationStore()
        void store.startOperation('op-1', type, {
          tier: 'creator',
          cycle: 'monthly',
          checkoutType: 'new',
          paymentIntentSource: 'subscription_required',
        })

        await vi.advanceTimersByTimeAsync(0)

        expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
          operation: 'operation',
          billing_client: 'legacy',
          stage: 'succeeded',
          outcome: 'success',
          billing_op_id: 'op-1',
          operation_type: type,
          tier: 'creator',
          cycle: 'monthly',
          checkout_type: 'new',
          payment_intent_source: 'subscription_required',
          duration_ms: expect.any(Number),
        })
      },
    )

    it('shows topup success message for topup operations', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(useToast().success).toHaveBeenCalledWith(
        'billingOperation.topupSuccess',
        { duration: 5000 },
      )
    })

    it('reports duration_ms as the time elapsed since the operation started', async () => {
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-1',
          status: 'pending',
          started_at: new Date().toISOString(),
        })
        .mockResolvedValue({
          id: 'op-1',
          status: 'succeeded',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(1500)

      const successEvent = vi
        .mocked(useTelemetry()?.trackBillingEvent)
        ?.mock.calls.map(([event]) => event)
        .find(
          (event) =>
            event.operation === 'operation' && event.stage === 'succeeded',
        )
      expect(successEvent?.duration_ms).toBeGreaterThanOrEqual(1500)
    })

    it('computes duration_ms from the caller-supplied attemptStartedAt, not from when startOperation() itself ran', async () => {
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-1',
          status: 'pending',
          started_at: new Date().toISOString(),
        })
        .mockResolvedValue({
          id: 'op-1',
          status: 'succeeded',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      // Simulate the canonical `started` event having fired 300ms before the
      // initiating API call returned and startOperation() itself ran.
      const attemptStartedAt = Date.now() - 300
      void store.startOperation('op-1', 'topup', { attemptStartedAt })

      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(1500)

      const successEvent = vi
        .mocked(useTelemetry()?.trackBillingEvent)
        ?.mock.calls.map(([event]) => event)
        .find(
          (event) => event.operation === 'topup' && event.stage === 'succeeded',
        )
      // Poll-observed time alone is ~1500ms; duration_ms must also include the
      // 300ms initiation latency that preceded startOperation() running.
      expect(successEvent?.duration_ms).toBeGreaterThanOrEqual(1800)
    })

    it('removes the received toast when operation succeeds', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      const receivedToast = vi.mocked(useToast().loading).mock.results[0].value

      await vi.advanceTimersByTimeAsync(0)

      expect(useToast().dismiss).toHaveBeenCalledWith(receivedToast)
    })

    it('resolves the terminal promise even if a success side effect throws', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })
      const error = new Error('toast rendering failed')
      vi.mocked(useToast().success).mockImplementation(() => {
        throw error
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      await expect(terminal).resolves.toMatchObject({ status: 'succeeded' })
      expect(mockReportError).toHaveBeenCalledWith(error, {
        surface: 'billing',
        errorType: 'failure_handling_billing_operation_success',
        context: { billing_op_id: 'op-1' },
      })
    })

    it('resolves the terminal promise even if cleanup throws', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })
      const error = new Error('toast cleanup failed')
      vi.mocked(useToast().dismiss).mockImplementationOnce(() => {
        throw error
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      await expect(terminal).resolves.toMatchObject({ status: 'succeeded' })
      expect(mockReportError).toHaveBeenCalledWith(error, {
        surface: 'billing',
        errorType: 'failure_handling_billing_operation_success',
        context: { billing_op_id: 'op-1' },
      })
    })

    it('resolves the terminal promise even if reconciliation throws synchronously', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })
      const error = new Error('reconcile failed')
      refreshed.mockImplementationOnce(() => {
        throw error
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      await expect(terminal).resolves.toMatchObject({ status: 'succeeded' })
      expect(mockReportError).toHaveBeenCalledWith(error, {
        surface: 'billing',
        errorType: 'failure_handling_billing_operation_success',
        context: { billing_op_id: 'op-1' },
      })
    })

    it('keeps success effects running if telemetry dispatch throws', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })
      const error = new Error('telemetry failed')
      const telemetry = useTelemetry()
      assert.exists(telemetry)

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'subscription')
      vi.mocked(telemetry.trackBillingEvent).mockImplementationOnce(() => {
        throw error
      })

      await vi.advanceTimersByTimeAsync(0)

      await expect(terminal).resolves.toMatchObject({ status: 'succeeded' })
      expect(refreshed.mock.calls).toEqual([['subscription']])
      expect(useBillingCapabilities().refresh).toHaveBeenCalledOnce()
      expect(useToast().success).toHaveBeenCalledWith(
        'billingOperation.subscriptionSuccess',
        { duration: 5000 },
      )
      expect(mockReportError).toHaveBeenCalledWith(error, {
        surface: 'billing',
        errorType: 'failure_tracking_billing_operation_success_telemetry',
        context: { billing_op_id: 'op-1' },
      })
    })
  })

  describe('polling failure', () => {
    it('does not expose backend details on subscription failure', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        error_message: 'workflow failed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      const operation = store.getOperation('op-1')
      expect(operation?.status).toBe('failed')
      expect(operation?.errorMessage).toBe(
        'billingOperation.subscriptionFailedDetail',
      )
      expect(store.hasPendingOperations).toBe(false)

      expect(useToast().error).toHaveBeenCalledWith(
        'billingOperation.subscriptionFailed',
        {
          description: 'billingOperation.subscriptionFailedDetail',
          duration: 7000,
        },
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'operation',
        billing_client: 'legacy',
        stage: 'failed',
        outcome: 'failure',
        billing_op_id: 'op-1',
        operation_type: 'subscription',
        tier: undefined,
        cycle: undefined,
        checkout_type: undefined,
        payment_intent_source: undefined,
        failure_category: 'provider_decline',
        duration_ms: expect.any(Number),
      })
    })

    // The terminal denominator, so it needs the same attribution the
    // numerator above carries. A poll left pending drains to the timeout
    // branch, which is the third of the three handlers that emit here.
    it.for([
      { polled: 'failed', failureCategory: 'provider_decline' },
      {
        polled: 'reconciliation_needed',
        failureCategory: 'reconciliation_needed',
      },
      { polled: 'pending', failureCategory: 'poll_timeout' },
    ] as const)(
      'carries the payment intent source onto the topup terminal event for a $polled poll',
      async ({ polled, failureCategory }) => {
        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          id: 'op-1',
          status: polled,
          started_at: new Date().toISOString(),
        })

        const store = useBillingOperationStore()
        void store.startOperation('op-1', 'topup', {
          attemptStartedAt: Date.now(),
          paymentIntentSource: 'agent_paywall',
        })

        await vi.advanceTimersByTimeAsync(0)
        await vi.runAllTimersAsync()

        expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
          operation: 'topup',
          billing_client: 'legacy',
          stage: 'failed',
          outcome: 'failure',
          billing_op_id: 'op-1',
          payment_intent_source: 'agent_paywall',
          failure_category: failureCategory,
          duration_ms: expect.any(Number),
        })
      },
    )

    it('categorizes a topup poll failure as a provider decline too', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation_type: 'topup',
          failure_category: 'provider_decline',
        }),
      )
    })

    it('stays silent when a checkout was superseded by a new plan choice', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        error_message: 'checkout_superseded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')?.status).toBe('failed')
      expect(useToast().error).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: 'failed',
          billing_op_id: 'op-1',
          failure_category: 'stale_operation',
        }),
      )
    })

    it('categorizes a cancel poll failure as an api rejection, not a provider decline', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'cancel')

      await vi.advanceTimersByTimeAsync(0)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation_type: 'cancel',
          failure_category: 'api_rejected',
        }),
      )
    })

    it('categorises both events when a superseded op was a downgrade', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        error_message: 'checkout_superseded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription', {
        downgradeToPersonal: {
          memberRemovalCount: 2,
          memberRemovalFailures: 0,
          targetTier: 'free',
          startedAt: Date.now(),
        },
      })

      await vi.advanceTimersByTimeAsync(0)

      // Both emissions must agree: a downgrade that was merely replaced is not
      // an unexplained billing failure in either event stream.
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'operation',
          stage: 'failed',
          failure_category: 'stale_operation',
        }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'downgrade_to_personal',
          stage: 'failed',
          failure_category: 'stale_operation',
        }),
      )
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ failure_category: 'unknown' }),
      )
    })

    it('reports duration_ms as the time elapsed since the operation started', async () => {
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-1',
          status: 'pending',
          started_at: new Date().toISOString(),
        })
        .mockResolvedValue({
          id: 'op-1',
          status: 'failed',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(1500)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'operation',
          stage: 'failed',
          duration_ms: expect.any(Number),
        }),
      )
      const failureEvent = vi
        .mocked(useTelemetry()?.trackBillingEvent)
        ?.mock.calls.map(([event]) => event)
        .find(
          (event) =>
            event.operation === 'operation' && event.stage === 'failed',
        )
      expect(failureEvent?.duration_ms).toBeGreaterThanOrEqual(1500)
    })

    it('uses default message when no error_message in response', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(useToast().error).toHaveBeenCalledWith(
        'billingOperation.topupFailed',
        { description: undefined, duration: 7000 },
      )
    })

    // The bank refused to approve the charge without the customer. A failed
    // operation has no action_url to offer, so the copy has to point at a fresh
    // attempt rather than a link — and it must not fall back to the generic
    // unknown-error text a top-up otherwise gets.
    it('asks for a fresh attempt when a failure reports authenticate_payment', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        recovery_action: 'authenticate_payment',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')).toMatchObject({
        status: 'failed',
        errorMessage: 'billingOperation.authenticatePaymentDetail',
        actionUrl: null,
      })
      expect(useToast().error).toHaveBeenCalledWith(
        'billingOperation.topupFailed',
        {
          description: 'billingOperation.authenticatePaymentDetail',
          duration: 7000,
        },
      )
    })

    it.for([
      {
        name: 'offers another attempt when the server says one can work',
        status: { recovery_action: 'authenticate_payment' as const },
        detail: 'billingOperation.authenticatePaymentDetail',
      },
      {
        name: 'does not offer an attempt the server says cannot succeed',
        status: {
          recovery_action: 'authenticate_payment' as const,
          retryable: false,
        },
        detail: 'billingOperation.authenticatePaymentBlockedDetail',
      },
      {
        name: 'keeps the coded reason when it names something more actionable',
        status: {
          recovery_action: 'authenticate_payment' as const,
          error_message: 'insufficient_funds',
        },
        detail: 'billingOperation.insufficientFundsDetail',
      },
    ])('$name', async ({ status, detail }) => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        started_at: new Date().toISOString(),
        ...status,
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')?.errorMessage).toBe(detail)
    })

    it('names a saved method that cannot be charged without the customer', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        error_message: 'subscribe_method_not_chargeable_off_session',
        recovery_action: 'replace_payment_method',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')).toMatchObject({
        status: 'failed',
        errorMessage: 'billingOperation.methodNotChargeableOffSessionDetail',
      })
      expect(useToast().error).toHaveBeenCalledWith(
        'billingOperation.subscriptionFailed',
        {
          description: 'billingOperation.methodNotChargeableOffSessionDetail',
          duration: 7000,
        },
      )
    })

    it('does not name a payment method for a downgrade to personal', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        error_message: 'subscribe_method_not_chargeable_off_session',
        recovery_action: 'replace_payment_method',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription', {
        downgradeToPersonal: {
          memberRemovalCount: 1,
          memberRemovalFailures: 0,
          startedAt: 0,
        },
      })

      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')?.errorMessage).not.toBe(
        'billingOperation.methodNotChargeableOffSessionDetail',
      )
    })

    // Neither operation presents a card, so no recovery action can describe one.
    it.for([
      { name: 'a cancellation', type: 'cancel' as const, metadata: undefined },
      {
        name: 'a downgrade to personal',
        type: 'subscription' as const,
        metadata: {
          downgradeToPersonal: {
            memberRemovalCount: 1,
            memberRemovalFailures: 0,
            startedAt: 0,
          },
        },
      },
    ])('never blames the bank for $name', async ({ type, metadata }) => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        recovery_action: 'authenticate_payment',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', type, metadata)

      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')?.errorMessage).not.toBe(
        'billingOperation.authenticatePaymentDetail',
      )
    })

    it('categorizes a downgrade-to-personal poll failure as an api rejection, not a provider decline', async () => {
      // Downgrade-to-personal never touches a card, so a poll failure here
      // can't be a card decline regardless of the shared 'subscription' type.
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-downgrade',
        status: 'failed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-downgrade', 'subscription', {
        downgradeToPersonal: {
          memberRemovalCount: 1,
          memberRemovalFailures: 0,
          targetTier: 'creator',
          startedAt: Date.now(),
        },
      })

      await vi.advanceTimersByTimeAsync(0)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'operation',
          operation_type: 'subscription',
          failure_category: 'api_rejected',
        }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'downgrade_to_personal',
          failure_category: 'api_rejected',
        }),
      )
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ failure_category: 'provider_decline' }),
      )
    })

    it('closes a downgrade to personal that needs reconciliation with one failed terminal', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-downgrade',
        status: 'reconciliation_needed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-downgrade', 'subscription', {
        tier: 'creator',
        cycle: 'monthly',
        checkoutType: 'change',
        attemptStartedAt: Date.now(),
        downgradeToPersonal: {
          memberRemovalCount: 3,
          memberRemovalFailures: 0,
          targetTier: 'creator',
          startedAt: Date.now() - 7_000,
        },
      })
      await vi.advanceTimersByTimeAsync(0)
      expect((await terminal).status).toBe('reconciliation_needed')
      await vi.runAllTimersAsync()

      const downgradeEvents = vi
        .mocked(useTelemetry()?.trackBillingEvent)
        ?.mock.calls.map(([event]) => event)
        .filter((event) => event.operation === 'downgrade_to_personal')
      expect(downgradeEvents).toEqual([
        {
          operation: 'downgrade_to_personal',
          billing_client: 'legacy',
          stage: 'failed',
          outcome: 'failure',
          member_removal_count: 3,
          member_removal_failures: 0,
          target_tier: 'creator',
          failure_category: 'reconciliation_needed',
          duration_ms: expect.any(Number),
        },
      ])
      expect(downgradeEvents?.[0]?.duration_ms).toBeGreaterThanOrEqual(7_000)
    })

    it('reports no downgrade terminal when a subscription that is not a downgrade needs reconciliation', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-reconcile',
        status: 'reconciliation_needed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-reconcile', 'subscription', {
        attemptStartedAt: Date.now(),
      })
      await vi.advanceTimersByTimeAsync(0)

      expect((await terminal).status).toBe('reconciliation_needed')
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'downgrade_to_personal' }),
      )
    })

    it('categorizes a subscription poll failure naming a connectivity issue as network, not a provider decline', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        error_message: 'network connection lost',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation_type: 'subscription',
          failure_category: 'network',
        }),
      )
    })

    it.for([
      {
        type: 'subscription' as const,
        errorMessage: 'insufficient_funds',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.insufficientFundsDetail',
      },
      {
        type: 'topup' as const,
        errorMessage: 'card_declined',
        summary: 'billingOperation.topupFailed',
        detail: 'billingOperation.paymentDeclinedDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'fraudulent',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.paymentDeclinedDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'lost_card',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.paymentDeclinedDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'stolen_card',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.paymentDeclinedDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'pickup_card',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.paymentDeclinedDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'invalid_account',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.paymentDeclinedDetail',
      },
      {
        type: 'topup' as const,
        errorMessage: 'card_velocity_exceeded',
        summary: 'billingOperation.topupFailed',
        detail: 'billingOperation.paymentDeclinedDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'incorrect_number',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.incorrectNumberDetail',
      },
      {
        type: 'topup' as const,
        errorMessage: 'invalid_number',
        summary: 'billingOperation.topupFailed',
        detail: 'billingOperation.incorrectNumberDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'reset_now_no_payment_method',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.noPaymentMethodDetail',
      },
      {
        type: 'topup' as const,
        errorMessage: 'topup_currency_incompatible',
        summary: 'billingOperation.topupFailed',
        detail: 'billingOperation.topupMethodIncompatibleDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'authentication_failed',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.authenticationFailedDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'authentication_required',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.authenticationFailedDetail',
      },
      {
        type: 'subscription' as const,
        errorMessage: 'payment_not_completed',
        summary: 'billingOperation.subscriptionFailed',
        detail: 'billingOperation.authenticationFailedDetail',
      },
      {
        type: 'topup' as const,
        errorMessage: 'payment_method_customer_decline',
        summary: 'billingOperation.topupFailed',
        detail: 'billingOperation.authenticationFailedDetail',
      },
      {
        type: 'topup' as const,
        errorMessage: 'payment_intent_payment_attempt_expired',
        summary: 'billingOperation.topupFailed',
        detail: 'billingOperation.authenticationFailedDetail',
      },
    ])(
      'shows an actionable $errorMessage message for $type failures',
      async ({ type, errorMessage, summary, detail }) => {
        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          id: 'op-1',
          status: 'failed',
          error_message: errorMessage,
          started_at: new Date().toISOString(),
        })

        const store = useBillingOperationStore()
        void store.startOperation('op-1', type)

        await vi.advanceTimersByTimeAsync(0)

        expect(store.getOperation('op-1')?.errorMessage).toBe(detail)
        expect(useToast().error).toHaveBeenCalledWith(summary, {
          description: detail,
          duration: 7000,
        })
      },
    )
  })

  describe('payment verification', () => {
    it('ignores a reported authentication challenge and settles on a later poll', async () => {
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-3ds',
          status: 'pending',
          authentication_state: 'requires_action',
          payment_intent_client_secret: 'pi_secret_current',
          started_at: new Date().toISOString(),
        })
        .mockResolvedValue({
          id: 'op-3ds',
          status: 'succeeded',
          authentication_state: 'succeeded',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-3ds', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-3ds')?.authenticationState).toBeNull()
      expect(store.subscriptionActionOperation).toBeUndefined()

      await vi.advanceTimersByTimeAsync(1_500)
      await expect(terminal).resolves.toMatchObject({ status: 'succeeded' })
    })

    it("carries only the latest poll's authentication deadline", async () => {
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-topup',
          status: 'pending',
          action_url: 'https://verify.example/token',
          authentication_deadline: '2026-10-30T15:40:00Z',
          started_at: new Date().toISOString(),
        })
        .mockResolvedValue({
          id: 'op-topup',
          status: 'pending',
          action_url: 'https://verify.example/token',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      void store.startOperation('op-topup', 'topup')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-topup')?.authenticationDeadline).toBe(
        '2026-10-30T15:40:00Z',
      )

      await vi.advanceTimersByTimeAsync(60_000)

      expect(
        store.getOperation('op-topup')?.authenticationDeadline,
      ).toBeUndefined()
    })

    it('falls back to the parked cadence once the discovery window passes while a blocked phase offers no action', async () => {
      let polls = 0
      vi.mocked(billingApi.getBillingOpStatus).mockImplementation(async () => {
        polls += 1
        return {
          id: 'op-3ds',
          status: 'pending',
          phase: polls === 1 ? 'in_progress' : 'awaiting_invoice_payment',
          started_at: new Date().toISOString(),
        }
      })
      void useBillingOperationStore().startOperation('op-3ds', 'subscription')
      await vi.advanceTimersByTimeAsync(76_000)
      const polledBeforeParking = vi.mocked(billingApi.getBillingOpStatus).mock
        .calls.length

      await vi.advanceTimersByTimeAsync(30_000)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(
        polledBeforeParking + 1,
      )
      await vi.advanceTimersByTimeAsync(30_000)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(
        polledBeforeParking + 2,
      )
    })

    it('notices a payment completed outside the tab while parked on verification', async () => {
      const actionUrl = 'https://invoice.stripe.com/i/auth'
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-topup',
          status: 'pending',
          action_url: actionUrl,
          started_at: new Date().toISOString(),
        })
        .mockResolvedValue({
          id: 'op-topup',
          status: 'succeeded',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-topup', 'topup')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-topup')).toMatchObject({
        status: 'pending',
        actionUrl,
      })

      await vi.advanceTimersByTimeAsync(31_000)
      expect((await terminal).status).toBe('succeeded')
    })

    it('terminates polling for reconciliation_needed and retains the operation id', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-reconcile',
        status: 'reconciliation_needed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-reconcile', 'subscription', {
        tier: 'creator',
        cycle: 'monthly',
        checkoutType: 'new',
        attemptStartedAt: Date.now(),
      })
      await vi.advanceTimersByTimeAsync(0)

      expect((await terminal).status).toBe('reconciliation_needed')
      expect(store.subscriptionActionOperation).toMatchObject({
        opId: 'op-reconcile',
        status: 'reconciliation_needed',
      })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledOnce()
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'operation',
        billing_client: 'legacy',
        stage: 'failed',
        outcome: 'failure',
        billing_op_id: 'op-reconcile',
        operation_type: 'subscription',
        tier: 'creator',
        cycle: 'monthly',
        checkout_type: 'new',
        payment_intent_source: undefined,
        failure_category: 'reconciliation_needed',
        duration_ms: 0,
      })
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'subscription_checkout',
        billing_client: 'legacy',
        stage: 'failed',
        outcome: 'failure',
        tier: 'creator',
        cycle: 'monthly',
        checkout_type: 'new',
        payment_intent_source: undefined,
        billing_op_id: 'op-reconcile',
        failure_category: 'reconciliation_needed',
        duration_ms: 0,
      })
    })

    it('keeps polling when only the authentication state reports reconciliation_needed', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-reconcile-auth',
        status: 'pending',
        authentication_state: 'reconciliation_needed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-reconcile-auth', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-reconcile-auth')?.status).toBe('pending')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(2)
    })
  })

  describe('polling timeout', () => {
    it('keeps a topup pending past the short timeout while parked on a payment method', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-topup-phase',
        status: 'pending',
        phase: 'awaiting_payment_method',
        started_at: new Date().toISOString(),
      })
      const store = useBillingOperationStore()
      void store.startOperation('op-topup-phase', 'topup')

      await vi.advanceTimersByTimeAsync(150_000)
      expect(store.getOperation('op-topup-phase')).toMatchObject({
        status: 'pending',
        authenticationRequiredSeen: false,
      })
    })

    it('keeps checkout recovery pending until the long timeout', async () => {
      const startedAt = Date.now()
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-checkout',
        status: 'pending',
        phase: 'awaiting_payment_method',
        started_at: new Date(startedAt).toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-checkout', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      await vi.advanceTimersByTimeAsync(1_500)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(5 * 60_000)
      expect(store.subscriptionActionOperation).toMatchObject({
        opId: 'op-checkout',
        status: 'pending',
        phase: 'awaiting_payment_method',
        actionUrl: null,
      })
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'timeout' }),
      )

      vi.setSystemTime(startedAt + 23 * 60 * 60_000 - 30_000)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(store.subscriptionActionOperation?.status).toBe('pending')

      await vi.advanceTimersByTimeAsync(30_000)
      expect((await terminal).status).toBe('timeout')
      expect(store.subscriptionActionOperation).toBeUndefined()
    })

    // A top-up parked on an invoice needing the bank's approval is blocked on
    // the customer for as long as the server holds the invoice open. Expiring
    // it under the short top-up budget clears actionUrl, which takes the
    // authentication link away while it is still the only way to finish.
    it('keeps a top-up parked on its invoice pending past the short top-up budget', async () => {
      const actionUrl = 'https://invoice.example/authenticate'
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-topup',
        status: 'pending',
        phase: 'awaiting_invoice_payment',
        action_url: actionUrl,
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-topup', 'topup')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.topupActionOperation).toMatchObject({
        opId: 'op-topup',
        status: 'pending',
        phase: 'awaiting_invoice_payment',
        actionUrl,
      })

      await vi.advanceTimersByTimeAsync(4 * 60 * 60_000)

      expect(store.topupActionOperation?.actionUrl).toBe(actionUrl)
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'timeout' }),
      )
    })

    // The link is served only to billing managers, so the phase alone has to
    // hold the operation open for everyone else watching it.
    it('keeps a top-up parked on its invoice pending without an action URL', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-topup',
        status: 'pending',
        phase: 'awaiting_invoice_payment',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-topup', 'topup')
      await vi.advanceTimersByTimeAsync(0)

      await vi.advanceTimersByTimeAsync(4 * 60 * 60_000)

      expect(store.getOperation('op-topup')?.status).toBe('pending')
    })

    // The phase moves on while the server finalizes the invoice the customer
    // just authenticated. Elapsed time is still counted from the start, so
    // re-reading the phase would measure the whole parked wait against the
    // short budget and fail the operation exactly as the payment settles.
    it('holds the long budget after the server advances the phase off the park', async () => {
      const startedAt = Date.now()
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-topup',
          status: 'pending',
          phase: 'awaiting_invoice_payment',
          started_at: new Date(startedAt).toISOString(),
        })
        .mockResolvedValue({
          id: 'op-topup',
          status: 'pending',
          phase: 'in_progress',
          started_at: new Date(startedAt).toISOString(),
        })

      const store = useBillingOperationStore()
      void store.startOperation('op-topup', 'topup')
      await vi.advanceTimersByTimeAsync(0)
      expect(store.getOperation('op-topup')?.phase).toBe(
        'awaiting_invoice_payment',
      )

      await vi.advanceTimersByTimeAsync(60 * 60_000)

      expect(store.getOperation('op-topup')).toMatchObject({
        status: 'pending',
        phase: 'in_progress',
      })
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'timeout' }),
      )
    })

    const PARKED_DEADLINE_MS = 23 * 60 * 60_000

    async function parkOnCardEntry() {
      const response: BillingOpStatusResponse = {
        id: 'op-parked',
        status: 'pending',
        phase: 'awaiting_payment_method',
        started_at: new Date().toISOString(),
      }
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(response)
      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-parked', 'subscription')
      await vi.advanceTimersByTimeAsync(6 * 60_000)
      return { store, terminal, response }
    }

    it.for([
      { phase: 'in_progress', intervalMs: 8_000 },
      { phase: 'awaiting_invoice_payment', intervalMs: 30_000 },
    ] as const)(
      'keeps a checkout pending after leaving a six-minute card-entry park for $phase',
      async ({ phase, intervalMs }) => {
        const { store, terminal, response } = await parkOnCardEntry()
        expect(store.getOperation('op-parked')).toMatchObject({
          actionUrl: null,
          authenticationState: null,
        })

        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          ...response,
          phase,
        })
        await vi.advanceTimersToNextTimerAsync()
        expect(store.getOperation('op-parked')?.phase).toBe(phase)

        vi.mocked(billingApi.getBillingOpStatus).mockClear()
        await vi.advanceTimersByTimeAsync(intervalMs)
        expect(billingApi.getBillingOpStatus).toHaveBeenCalledOnce()
        expect(store.getOperation('op-parked')?.status).toBe('pending')
        expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
          expect.objectContaining({ stage: 'timeout' }),
        )

        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          ...response,
          status: 'succeeded',
        })
        await vi.advanceTimersByTimeAsync(intervalMs)
        expect((await terminal).status).toBe('succeeded')
      },
    )

    it('keeps the original 23-hour deadline after leaving a card-entry park', async () => {
      const adoptedAt = Date.now()
      const { store, terminal, response } = await parkOnCardEntry()

      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        ...response,
        phase: 'in_progress',
      })
      await vi.advanceTimersToNextTimerAsync()
      expect(store.getOperation('op-parked')?.phase).toBe('in_progress')

      vi.setSystemTime(adoptedAt + PARKED_DEADLINE_MS - 8_000)
      await vi.advanceTimersByTimeAsync(8_000)
      expect(store.getOperation('op-parked')?.status).toBe('pending')
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'timeout' }),
      )

      await vi.advanceTimersByTimeAsync(8_000)
      expect((await terminal).status).toBe('timeout')
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: 'timeout',
          failure_category: 'poll_timeout',
          duration_ms: PARKED_DEADLINE_MS + 8_000,
        }),
      )
    })

    it('times out a subscription while its workspace is inactive', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-2',
      })

      await vi.advanceTimersByTimeAsync(5 * 60_000 + 8001)

      expect(store.getOperation('op-1')?.status).toBe('timeout')
    })

    it('restarts a subscription operation after a polling timeout', async () => {
      let status: 'pending' | 'succeeded' = 'pending'
      vi.mocked(billingApi.getBillingOpStatus).mockImplementation(async () => ({
        id: 'op-1',
        status,
        started_at: new Date().toISOString(),
      }))

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(5 * 60_000 + 8001)
      expect(store.getOperation('op-1')?.status).toBe('timeout')

      status = 'succeeded'
      const retry = store.startOperation('op-1', 'subscription')

      expect(store.getOperation('op-1')?.status).toBe('pending')
      expect(store.isSettingUp).toBe(true)

      await vi.advanceTimersByTimeAsync(0)
      expect((await retry).status).toBe('succeeded')
    })

    it('allows five minutes to discover a subscription action', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      await vi.advanceTimersByTimeAsync(121_000)
      expect(store.getOperation('op-1')?.status).toBe('pending')

      await vi.advanceTimersByTimeAsync(181_000)
      await vi.runAllTimersAsync()

      const operation = store.getOperation('op-1')
      expect(operation?.status).toBe('timeout')
      expect(store.hasPendingOperations).toBe(false)

      expect(useToast().error).toHaveBeenCalledWith(
        'billingOperation.subscriptionTimeout',
      )
    })

    it('reports duration_ms of at least the timeout threshold', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(121_000)
      await vi.runAllTimersAsync()

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'operation',
          stage: 'timeout',
          duration_ms: expect.any(Number),
        }),
      )
      const timeoutEvent = vi
        .mocked(useTelemetry()?.trackBillingEvent)
        ?.mock.calls.map(([event]) => event)
        .find(
          (event) =>
            event.operation === 'operation' && event.stage === 'timeout',
        )
      expect(timeoutEvent?.duration_ms).toBeGreaterThanOrEqual(120_000)
    })

    it('keeps a valid action URL pending past discovery and clears it on success', async () => {
      const actionUrl = 'https://verify.example/sensitive-token'
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-1',
          status: 'pending',
          started_at: new Date().toISOString(),
          action_url: actionUrl,
        })
        .mockResolvedValue({
          id: 'op-1',
          status: 'pending',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')?.actionUrl).toBe(actionUrl)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(store.getOperation('op-1')).toMatchObject({
        status: 'pending',
        actionUrl: null,
        authenticationRequiredSeen: true,
      })

      await vi.advanceTimersByTimeAsync(4.5 * 60_000)
      expect(store.getOperation('op-1')?.status).toBe('pending')

      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValueOnce({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })
      await vi.advanceTimersByTimeAsync(30_000)
      expect((await terminal).status).toBe('succeeded')
      expect(store.getOperation('op-1')?.actionUrl).toBeNull()
      expect(
        JSON.stringify([
          vi.mocked(useToast().error).mock.calls,
          vi.mocked(useToast().info).mock.calls,
          vi.mocked(useToast().loading).mock.calls,
          vi.mocked(useToast().success).mock.calls,
          vi.mocked(useToast().warning).mock.calls,
        ]),
      ).not.toContain(actionUrl)
      expect(
        JSON.stringify(
          vi.mocked(useTelemetry()?.trackBillingEvent)?.mock.calls,
        ),
      ).not.toContain(actionUrl)
    })

    it('replaces the processing toast when the operation parks on a bank challenge', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
        action_url: 'https://verify.example/sensitive-token',
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      expect(useToast().loading).toHaveBeenCalledWith(
        'billingOperation.subscriptionProcessing',
      )

      await vi.advanceTimersByTimeAsync(0)

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'warning',
          title: 'billingOperation.subscriptionActionRequired',
        }),
      ])
    })

    it('announces verification immediately when the action URL is known at start', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation(
        'op-1',
        'topup',
        undefined,
        'https://verify.example/sensitive-token',
      )

      expect(useToast().warning).toHaveBeenCalledWith(
        'billingOperation.topupActionRequired',
      )
      expect(useToast().loading).not.toHaveBeenCalledWith(
        'billingOperation.topupProcessing',
      )
    })

    it('returns to processing when the action URL clears while still pending', async () => {
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-1',
          status: 'pending',
          started_at: new Date().toISOString(),
          action_url: 'https://verify.example/sensitive-token',
        })
        .mockResolvedValue({
          id: 'op-1',
          status: 'pending',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      expect(useToast().warning).toHaveBeenCalledWith(
        'billingOperation.subscriptionActionRequired',
      )

      // The verification action is gone, so the prompt pointing at it must go
      // too rather than asking for something the customer can no longer do.
      await vi.advanceTimersByTimeAsync(30_000)

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'loading',
          title: 'billingOperation.subscriptionProcessing',
        }),
      ])
    })

    it('does not re-announce verification on later polls', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
        action_url: 'https://verify.example/sensitive-token',
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      const actionRequiredAdds = () =>
        vi
          .mocked(useToast().warning)
          .mock.calls.filter(
            ([title]) =>
              title === 'billingOperation.subscriptionActionRequired',
          ).length

      expect(actionRequiredAdds()).toBe(1)

      await vi.advanceTimersByTimeAsync(30_000)
      await vi.advanceTimersByTimeAsync(30_000)

      expect(actionRequiredAdds()).toBe(1)
    })

    it('rejects an action URL received after the discovery deadline', async () => {
      const actionUrl = 'https://verify.example/sensitive-token'
      let resolveStatus!: (response: BillingOpStatusResponse) => void
      vi.mocked(billingApi.getBillingOpStatus).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStatus = resolve
          }),
      )

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1)

      resolveStatus({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
        action_url: actionUrl,
      })
      await vi.advanceTimersByTimeAsync(0)

      expect((await terminal).status).toBe('timeout')
      expect(store.getOperation('op-1')?.actionUrl).toBeNull()
      expect(JSON.stringify([...store.operations.values()])).not.toContain(
        actionUrl,
      )
    })

    // The response that widens the budget is the one being judged: a slow first
    // read is the whole reason the short budget elapsed, so discarding it takes
    // away the link the customer needs.
    it('keeps a parked first response that lands after the short budget', async () => {
      const actionUrl = 'https://invoice.example/authenticate'
      let resolveStatus!: (response: BillingOpStatusResponse) => void
      vi.mocked(billingApi.getBillingOpStatus).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStatus = resolve
          }),
      )

      const store = useBillingOperationStore()
      void store.startOperation('op-topup', 'topup')
      await vi.advanceTimersByTimeAsync(120_000 + 1)

      resolveStatus({
        id: 'op-topup',
        status: 'pending',
        started_at: new Date().toISOString(),
        phase: 'awaiting_invoice_payment',
        action_url: actionUrl,
      })
      await vi.advanceTimersByTimeAsync(0)

      expect(store.topupActionOperation).toMatchObject({
        opId: 'op-topup',
        status: 'pending',
        phase: 'awaiting_invoice_payment',
        actionUrl,
      })
    })

    it('accepts a terminal response received after the discovery deadline', async () => {
      let resolveStatus!: (response: BillingOpStatusResponse) => void
      vi.mocked(billingApi.getBillingOpStatus).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStatus = resolve
          }),
      )

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1)

      resolveStatus({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })
      await vi.advanceTimersByTimeAsync(0)

      expect((await terminal).status).toBe('succeeded')
    })

    it('ignores non-HTTPS action URLs', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
        action_url: 'http://verify.example/sensitive-token',
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')?.actionUrl).toBeNull()
    })

    it('exposes topup actions only for the active workspace', async () => {
      const actionUrl = 'https://verify.example/sensitive-token'
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
        action_url: actionUrl,
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.topupActionOperation?.actionUrl).toBe(actionUrl)
      expect(store.isAddingCredits).toBe(true)

      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-2',
      })

      expect(store.topupActionOperation).toBeUndefined()
      expect(store.isAddingCredits).toBe(false)
    })

    it('only exposes subscription actions for the active workspace', async () => {
      const actionUrl = 'https://verify.example/sensitive-token'
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
        action_url: actionUrl,
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.subscriptionActionOperation?.actionUrl).toBe(actionUrl)
      expect(store.isSettingUp).toBe(true)

      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-2',
      })

      expect(store.subscriptionActionOperation).toBeUndefined()
      expect(store.isSettingUp).toBe(false)
    })

    it('ignores a response that completes after switching workspaces', async () => {
      const actionUrl = 'https://verify.example/sensitive-token'
      let resolveStatus!: (response: BillingOpStatusResponse) => void
      vi.mocked(billingApi.getBillingOpStatus).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStatus = resolve
          }),
      )

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-2',
      })

      resolveStatus({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
        action_url: actionUrl,
      })
      await vi.advanceTimersByTimeAsync(0)

      expect(store.getOperation('op-1')).toMatchObject({
        status: 'pending',
        actionUrl: null,
      })
      expect(store.subscriptionActionOperation).toBeUndefined()
    })

    it('shows topup timeout message for topup operations', async () => {
      const startedAt = Date.now()
      vi.mocked(billingApi.getBillingOpStatus).mockImplementation(async () => ({
        id: 'op-1',
        status:
          Date.now() - startedAt > 120_000
            ? ('succeeded' as const)
            : ('pending' as const),
        started_at: new Date().toISOString(),
      }))

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(121_000)
      await vi.runAllTimersAsync()

      expect(useToast().error).toHaveBeenCalledWith(
        'billingOperation.topupTimeout',
      )
    })

    it('keeps polling a topup while authentication is required', async () => {
      const actionUrl = 'https://verify.example/sensitive-token'
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
        action_url: actionUrl,
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(121_000)

      expect(store.getOperation('op-1')).toMatchObject({
        status: 'pending',
        actionUrl,
        authenticationRequiredSeen: true,
      })
      expect(
        vi.mocked(useToast().error).mock.calls.map(([title]) => title),
      ).not.toContain('billingOperation.topupTimeout')
    })
  })

  describe('retention operations', () => {
    it('leaves the refresh and the outcome to the offer dialog', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'retention')

      await vi.advanceTimersByTimeAsync(0)
      const operation = await terminal

      expect(operation.status).toBe('succeeded')
      expect(refreshed).not.toHaveBeenCalled()
      expect(
        useWorkspaceBillingStateStore().updateSummary,
      ).not.toHaveBeenCalled()
      expect(useSettingsDialog().show).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
    })

    it.for(['failed', 'reconciliation_needed'] as const)(
      'leaves a %s outcome to the offer dialog',
      async (status) => {
        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          id: 'op-1',
          status,
          started_at: new Date().toISOString(),
        })

        const store = useBillingOperationStore()
        const terminal = store.startOperation('op-1', 'retention')

        await vi.advanceTimersByTimeAsync(0)
        const operation = await terminal

        expect(operation.status).toBe(status)
        expect(useToast().toasts).toEqual([])
      },
    )

    it('polls only while its launch workspace is active', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'retention', {
        workspaceId: 'workspace-2',
      })
      await vi.advanceTimersByTimeAsync(0)

      expect(billingApi.getBillingOpStatus).not.toHaveBeenCalled()

      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-2',
      })
      await vi.advanceTimersByTimeAsync(5_000)

      expect(billingApi.getBillingOpStatus).toHaveBeenCalledWith('op-1')
    })
  })

  describe('cancel operations', () => {
    it('does not show a processing toast for cancel operations', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'cancel')

      expect(useToast().toasts).toEqual([])
    })

    it('resolves with the succeeded operation and refreshes status', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'cancel')

      await vi.advanceTimersByTimeAsync(0)
      const operation = await terminal

      expect(operation.status).toBe('succeeded')
      expect(refreshed.mock.calls).toEqual([['account']])
      expect(
        useWorkspaceBillingStateStore().updateSummary,
      ).toHaveBeenCalledWith('workspace-1', {
        isSubscribed: false,
      })
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'operation',
        billing_client: 'legacy',
        stage: 'succeeded',
        outcome: 'success',
        billing_op_id: 'op-1',
        operation_type: 'cancel',
        duration_ms: expect.any(Number),
      })
    })

    it('resolves the terminal outcome even when the post-success refresh fails', async () => {
      refreshed.mockRejectedValueOnce(new Error('refresh failed'))
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'cancel')

      await vi.advanceTimersByTimeAsync(0)
      const operation = await terminal

      expect(operation.status).toBe('succeeded')
    })

    it('does not open the settings dialog or toast on cancel success', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'cancel')

      await vi.advanceTimersByTimeAsync(0)
      await terminal

      expect(useSettingsDialog().show).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
    })

    it('resolves with a failed operation and default message, no toast', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'failed',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'cancel')

      await vi.advanceTimersByTimeAsync(0)
      const operation = await terminal

      expect(operation.status).toBe('failed')
      expect(operation.errorMessage).toBe('billingOperation.cancelFailed')
      expect(
        useWorkspaceBillingStateStore().updateSummary,
      ).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'operation',
          stage: 'failed',
          billing_op_id: 'op-1',
          operation_type: 'cancel',
        }),
      )
    })

    it('resolves with a timeout operation after 2 minutes, no toast', async () => {
      const startedAt = Date.now()
      vi.mocked(billingApi.getBillingOpStatus).mockImplementation(async () => ({
        id: 'op-1',
        status:
          Date.now() - startedAt > 120_000
            ? ('succeeded' as const)
            : ('pending' as const),
        started_at: new Date().toISOString(),
      }))

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'cancel')

      await vi.advanceTimersByTimeAsync(121_000)
      await vi.runAllTimersAsync()
      const operation = await terminal

      expect(operation.status).toBe('timeout')
      expect(operation.errorMessage).toBe('billingOperation.cancelTimeout')
      expect(
        useWorkspaceBillingStateStore().updateSummary,
      ).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'operation',
          stage: 'timeout',
          billing_op_id: 'op-1',
          operation_type: 'cancel',
        }),
      )
    })
  })

  describe('exponential backoff', () => {
    it('uses exponential backoff for polling intervals', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1500)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(2250)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(3)
    })

    it('caps polling interval at 8 seconds', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(60_000)

      const callCountBefore = vi.mocked(billingApi.getBillingOpStatus).mock
        .calls.length

      await vi.advanceTimersByTimeAsync(8000)

      expect(
        vi.mocked(billingApi.getBillingOpStatus).mock.calls.length,
      ).toBeGreaterThan(callCountBefore)
    })
  })

  describe('network errors', () => {
    it('continues polling on network errors', async () => {
      vi.mocked(billingApi.getBillingOpStatus)
        .mockRejectedValueOnce(new Error('Network error'))
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({
          id: 'op-1',
          status: 'succeeded',
          started_at: new Date().toISOString(),
        } satisfies BillingOpStatusResponse)

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)
      expect(store.getOperation('op-1')?.status).toBe('pending')

      await vi.advanceTimersByTimeAsync(1500)
      expect(store.getOperation('op-1')?.status).toBe('pending')

      await vi.advanceTimersByTimeAsync(2250)
      expect(store.getOperation('op-1')?.status).toBe('succeeded')
    })

    it('keeps an uncertain operation pending through repeated failures', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockRejectedValue(
        new Error('Network error'),
      )

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'subscription')
      let resolved = false
      void terminal.then(() => {
        resolved = true
      })

      await vi.advanceTimersByTimeAsync(20_000)

      expect(store.getOperation('op-1')?.status).toBe('pending')
      expect(store.hasPendingOperations).toBe(true)
      expect(resolved).toBe(false)
      expect(useToast().error).not.toHaveBeenCalled()
    })

    it('polls pending operations immediately when the page becomes visible', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      await vi.advanceTimersByTimeAsync(0)
      const pollCount = vi.mocked(billingApi.getBillingOpStatus).mock.calls
        .length

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      })
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(0)

      expect(
        vi.mocked(billingApi.getBillingOpStatus).mock.calls.length,
      ).toBeGreaterThan(pollCount)
    })
  })

  describe('clearOperation', () => {
    it('removes operation from the store', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      expect(store.operations.size).toBe(1)

      store.clearOperation('op-1')

      expect(store.operations.size).toBe(0)
      expect(store.getOperation('op-1')).toBeUndefined()
    })
  })

  describe('dismissOperation', () => {
    it('hides a topup awaiting verification from the selectors without stopping it', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        action_url: 'https://invoice.stripe.com/i/auth',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')
      await vi.advanceTimersByTimeAsync(0)

      expect(store.topupActionOperation).toMatchObject({ opId: 'op-1' })

      store.dismissOperation('op-1')

      expect(store.topupActionOperation).toBeUndefined()
      expect(store.isAddingCredits).toBe(false)
      expect(store.operations.size).toBe(1)
      expect(store.getOperation('op-1')).toMatchObject({
        status: 'pending',
        dismissed: true,
      })
    })

    it('still resolves normally if the dismissed operation later succeeds', async () => {
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          id: 'op-1',
          status: 'pending',
          action_url: 'https://invoice.stripe.com/i/auth',
          started_at: new Date().toISOString(),
        })
        .mockResolvedValue({
          id: 'op-1',
          status: 'succeeded',
          started_at: new Date().toISOString(),
        })

      const store = useBillingOperationStore()
      const terminal = store.startOperation('op-1', 'topup')
      await vi.advanceTimersByTimeAsync(0)

      store.dismissOperation('op-1')
      expect(store.topupActionOperation).toBeUndefined()

      await vi.advanceTimersByTimeAsync(60_000)

      expect((await terminal).status).toBe('succeeded')
    })
  })

  describe('multiple operations', () => {
    it('can track multiple operations concurrently', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockImplementation(
        async (opId: string) => ({
          id: opId,
          status: 'pending' as const,
          started_at: new Date().toISOString(),
        }),
      )

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')
      void store.startOperation('op-2', 'topup')

      expect(store.operations.size).toBe(2)
      expect(store.hasPendingOperations).toBe(true)

      vi.mocked(billingApi.getBillingOpStatus).mockImplementation(
        async (opId: string) => ({
          id: opId,
          status:
            opId === 'op-1' ? ('succeeded' as const) : ('pending' as const),
          started_at: new Date().toISOString(),
        }),
      )

      await vi.advanceTimersByTimeAsync(1500)

      expect(store.getOperation('op-1')?.status).toBe('succeeded')
      expect(store.getOperation('op-2')?.status).toBe('pending')
      expect(store.hasPendingOperations).toBe(true)
    })
  })

  describe('unsettledSubscriptionOperation', () => {
    it.for([
      { type: 'subscription', status: 'pending', expected: 'op-1' },
      {
        type: 'subscription',
        status: 'reconciliation_needed',
        expected: 'op-1',
      },
      { type: 'subscription', status: 'succeeded', expected: undefined },
      { type: 'subscription', status: 'failed', expected: undefined },
      { type: 'topup', status: 'pending', expected: undefined },
    ] as const)(
      'is $expected for a $type that is $status',
      async ({ type, status, expected }) => {
        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          id: 'op-1',
          status,
          started_at: new Date().toISOString(),
        })
        const store = useBillingOperationStore()

        void store.startOperation('op-1', type)
        await vi.advanceTimersByTimeAsync(0)

        expect(store.unsettledSubscriptionOperation?.opId).toBe(expected)
      },
    )
  })

  describe('isSettingUp', () => {
    it('returns true when there is a pending subscription operation', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      expect(store.isSettingUp).toBe(true)
    })

    it('returns false when there is no pending subscription operation', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      await vi.advanceTimersByTimeAsync(0)

      expect(store.isSettingUp).toBe(false)
    })

    it('returns false when only topup operations are pending', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      expect(store.isSettingUp).toBe(false)
    })

    it.for([
      { served: undefined, expected: false },
      { served: 'https://pay.example/op-1', expected: true },
    ] as const)(
      'is setting up a checkout parked on a payment method only while a link is served ($served)',
      async ({ served, expected }) => {
        vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
          id: 'op-1',
          status: 'pending',
          phase: 'awaiting_payment_method',
          started_at: new Date().toISOString(),
          ...(served ? { action_url: served } : {}),
        })

        const store = useBillingOperationStore()
        void store.startOperation('op-1', 'subscription')
        await vi.advanceTimersByTimeAsync(0)

        expect(store.getOperation('op-1')?.phase).toBe(
          'awaiting_payment_method',
        )
        expect(store.isSettingUp).toBe(expected)
      },
    )
  })

  describe('isAddingCredits', () => {
    it('returns true when there is a pending topup operation', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      expect(store.isAddingCredits).toBe(true)
    })

    it('returns false when there is no pending topup operation', async () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'topup')

      await vi.advanceTimersByTimeAsync(0)

      expect(store.isAddingCredits).toBe(false)
    })

    it('returns false when only subscription operations are pending', () => {
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        id: 'op-1',
        status: 'pending',
        started_at: new Date().toISOString(),
      })

      const store = useBillingOperationStore()
      void store.startOperation('op-1', 'subscription')

      expect(store.isAddingCredits).toBe(false)
    })
  })
})
