import type { PreviewSubscribeResponse } from '@comfyorg/billing-core'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import type { Component } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import type DowngradeContent from '@/platform/billing/components/dialogs/DowngradeRemoveMembersDialogContent.vue'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useDialogStore } from '@/stores/dialogStore'
/**
 * showDowngradeToPersonalDialog must refresh members before the no-members
 * fast path and stay non-dismissable (ESC derives from `closable` in
 * dialogStore); fast-path failures must toast.
 */

const refreshMembers = vi.hoisted(() => vi.fn())
const previewDowngrade = vi.hoisted(() => vi.fn())
const downgradeToPersonal = vi.hoisted(() => vi.fn())
const hasOtherMembers = vi.hoisted(() => ({ value: false }))
const useDowngradeToPersonal = vi.hoisted(() => vi.fn())

const {
  ReactivationConfirmationRequiredError,
  ReactivationAmountChangedError,
} = vi.hoisted(() => {
  class ReactivationConfirmationRequiredError extends Error {
    constructor(
      public preview: Pick<
        PreviewSubscribeResponse,
        'cost_today_cents' | 'project_change'
      >,
    ) {
      super('reactivation confirmation required')
    }
  }
  class ReactivationAmountChangedError extends Error {
    constructor(public preview: { cost_today_cents: number }) {
      super('reactivation amount changed')
    }
  }
  return {
    ReactivationConfirmationRequiredError,
    ReactivationAmountChangedError,
  }
})

vi.mock(import('@/i18n'))

vi.mock(import('@comfyorg/telemetry'))

beforeEach(() => {
  useDowngradeToPersonal.mockReturnValue({
    hasOtherMembers,
    refreshMembers,
    previewDowngrade,
    downgradeToPersonal,
  })
  const billing = useBillingContext()
  billing.canAccessSubscriptionFeatures = computed(() => true)
  billing.isFreeTier = computed(() => false)
  billing.type = computed(() => 'workspace')
  vi.mocked(useBillingContext).mockReturnValue(billing)
})

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
}))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock<unknown>(
  import('@/platform/billing/composables/useDowngradeToPersonal'),
  () => ({
    useDowngradeToPersonal,
    ReactivationConfirmationRequiredError,
    ReactivationAmountChangedError,
  }),
)

vi.mock<unknown>(
  import('@/platform/billing/components/dialogs/DowngradeRemoveMembersDialogContent.vue'),
  () => ({ default: { name: 'DowngradeRemoveMembersDialogContent' } }),
)

import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'

describe('showDowngradeToPersonalDialog', () => {
  beforeEach(() => {
    hasOtherMembers.value = false
    refreshMembers.mockResolvedValue(undefined)
    previewDowngrade.mockResolvedValue({
      preview: {
        allowed: true,
        transition_type: 'downgrade',
        cost_today_cents: 0,
      },
      requiresReactivationConfirmation: false,
    })
    downgradeToPersonal.mockResolvedValue(undefined)
  })

  const options = { planName: 'Standard', planSlug: 'standard-monthly' }

  it('refreshes members before deciding the no-members fast path', async () => {
    const calls: string[] = []
    refreshMembers.mockImplementation(() => {
      calls.push('refresh')
      return Promise.resolve()
    })
    downgradeToPersonal.mockImplementation(() => {
      calls.push('downgrade')
      return Promise.resolve()
    })

    await useBillingDialogs().showDowngradeToPersonalDialog(options)

    expect(calls).toEqual(['refresh', 'downgrade'])
    expect(downgradeToPersonal).toHaveBeenCalledWith('standard-monthly')
    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
  })

  it('hands the surface the downgrade was started from to the downgrade', async () => {
    await useBillingDialogs().showDowngradeToPersonalDialog({
      ...options,
      paymentIntentSource: 'team_members_panel',
    })

    expect(useDowngradeToPersonal).toHaveBeenCalledExactlyOnceWith({
      paymentIntentSource: 'team_members_panel',
    })
  })

  it('returns the downgrade result from the no-members fast path', async () => {
    const result = {
      preview: { allowed: true, transition_type: 'downgrade' },
      response: { billing_op_id: 'op-1', status: 'subscribed' },
    }
    downgradeToPersonal.mockResolvedValue(result)

    await expect(
      useBillingDialogs().showDowngradeToPersonalDialog(options),
    ).resolves.toStrictEqual(result)
  })

  it('shows a non-dismissable confirm dialog when other members exist', async () => {
    hasOtherMembers.value = true

    const resultPromise =
      useBillingDialogs().showDowngradeToPersonalDialog(options)
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledOnce(),
    )

    expect(downgradeToPersonal).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'downgrade-remove-members',
    })
    const [args] = vi.mocked(
      useDialogStore().showDialog<Component, typeof DowngradeContent>,
    ).mock.calls[0]
    assert(args.props)
    expect(args.key).toBe('downgrade-remove-members')
    expect(args.props.requiresRemoval).toBe(true)
    expect(args.props.requiresReactivation).toBe(false)
    expect(args.dialogComponentProps?.closable).toBe(false)
    expect(args.dialogComponentProps?.dismissOnPointerDownOutside).toBe(false)

    assert(args.dialogComponentProps?.onClose)
    args.dialogComponentProps.onClose()
    await expect(resultPromise).resolves.toBeNull()
  })

  it('shows the confirm dialog for a cancelled subscription even with no other members', async () => {
    hasOtherMembers.value = false
    previewDowngrade.mockResolvedValue({
      preview: {
        allowed: true,
        transition_type: 'downgrade',
        cost_today_cents: 1500,
      },
      requiresReactivationConfirmation: true,
    })

    const resultPromise =
      useBillingDialogs().showDowngradeToPersonalDialog(options)
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledOnce(),
    )

    expect(downgradeToPersonal).not.toHaveBeenCalled()
    const [args] = vi.mocked(
      useDialogStore().showDialog<Component, typeof DowngradeContent>,
    ).mock.calls[0]
    assert(args.props)
    expect(args.props.requiresRemoval).toBe(false)
    expect(args.props.requiresReactivation).toBe(true)
    expect(args.props.chargeCents).toBe(1500)

    assert(args.dialogComponentProps?.onClose)
    args.dialogComponentProps.onClose()
    await resultPromise
  })

  it('shows the confirm dialog with the frozen projects even with no other members', async () => {
    const projectChange = {
      freezes_projects: [{ id: 'p1', name: 'Marketing' }],
      over_project_limit: false,
    }
    previewDowngrade.mockResolvedValue({
      preview: {
        allowed: true,
        transition_type: 'downgrade',
        cost_today_cents: 0,
        project_change: projectChange,
      },
      requiresReactivationConfirmation: false,
    })

    const resultPromise =
      useBillingDialogs().showDowngradeToPersonalDialog(options)
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledOnce(),
    )

    expect(downgradeToPersonal).not.toHaveBeenCalled()
    const [args] = vi.mocked(
      useDialogStore().showDialog<Component, typeof DowngradeContent>,
    ).mock.calls[0]
    assert(args.props)
    expect(args.props.projectChange).toStrictEqual(projectChange)

    assert(args.dialogComponentProps?.onClose)
    args.dialogComponentProps.onClose()
    await resultPromise
  })

  it('returns the downgrade result after member confirmation', async () => {
    const result = {
      preview: { allowed: true, transition_type: 'downgrade' },
      response: { billing_op_id: 'op-1', status: 'subscribed' },
    }
    hasOtherMembers.value = true
    downgradeToPersonal.mockResolvedValue(result)

    const resultPromise =
      useBillingDialogs().showDowngradeToPersonalDialog(options)
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledOnce(),
    )
    const [args] = vi.mocked(
      useDialogStore().showDialog<Component, typeof DowngradeContent>,
    ).mock.calls[0]
    assert(args.props)

    assert(typeof args.props.onConfirm === 'function')
    await args.props.onConfirm('standard-monthly', false)

    expect(downgradeToPersonal).toHaveBeenCalledWith(
      'standard-monthly',
      false,
      0,
    )
    await expect(resultPromise).resolves.toStrictEqual(result)
  })

  it('forwards the confirmed reactivation flag from the dialog to downgradeToPersonal', async () => {
    hasOtherMembers.value = true
    previewDowngrade.mockResolvedValue({
      preview: {
        allowed: true,
        transition_type: 'downgrade',
        cost_today_cents: 1500,
      },
      requiresReactivationConfirmation: true,
    })

    const resultPromise =
      useBillingDialogs().showDowngradeToPersonalDialog(options)
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledOnce(),
    )
    const [args] = vi.mocked(
      useDialogStore().showDialog<Component, typeof DowngradeContent>,
    ).mock.calls[0]
    assert(args.props)

    assert(typeof args.props.onConfirm === 'function')
    await args.props.onConfirm('standard-monthly', true)

    expect(downgradeToPersonal).toHaveBeenCalledWith(
      'standard-monthly',
      true,
      1500,
    )
    await resultPromise
  })

  it('updates the open dialog with fresh values and lets a retry succeed after status drift', async () => {
    // Open-time state: not canceled, so the dialog was never told to send
    // confirmReactivation. The subscription gets canceled before the user
    // clicks confirm; downgradeToPersonal's own fresh preview catches it.
    hasOtherMembers.value = true
    previewDowngrade.mockResolvedValue({
      preview: {
        allowed: true,
        transition_type: 'downgrade',
        cost_today_cents: 0,
      },
      requiresReactivationConfirmation: false,
    })
    downgradeToPersonal.mockRejectedValueOnce(
      new ReactivationConfirmationRequiredError({
        cost_today_cents: 1500,
        project_change: {
          freezes_projects: [{ id: 'proj-studio', name: 'Studio' }],
          over_project_limit: false,
        },
      }),
    )
    const result = {
      preview: { allowed: true, transition_type: 'downgrade' },
      response: { billing_op_id: 'op-retry', status: 'subscribed' },
    }
    downgradeToPersonal.mockResolvedValueOnce(result)

    const resultPromise =
      useBillingDialogs().showDowngradeToPersonalDialog(options)
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledOnce(),
    )
    const [args] = vi.mocked(
      useDialogStore().showDialog<Component, typeof DowngradeContent>,
    ).mock.calls[0]
    assert(args.props)
    assert(typeof args.props.onConfirm === 'function')
    expect(args.props.requiresReactivation).toBe(false)
    expect(args.props.chargeCents).toBe(0)

    await expect(
      args.props.onConfirm('standard-monthly', false),
    ).rejects.toThrow(ReactivationConfirmationRequiredError)

    expect(useDialogStore().updateDialog).toHaveBeenCalledWith({
      key: 'downgrade-remove-members',
      contentProps: {
        requiresReactivation: true,
        chargeCents: 1500,
        projectChange: {
          freezes_projects: [{ id: 'proj-studio', name: 'Studio' }],
          over_project_limit: false,
        },
      },
    })
    expect(downgradeToPersonal).toHaveBeenNthCalledWith(
      1,
      'standard-monthly',
      false,
      0,
    )

    // Retry: the dialog's onConfirm closure now carries the corrected values.
    await args.props.onConfirm('standard-monthly', true)

    expect(downgradeToPersonal).toHaveBeenNthCalledWith(
      2,
      'standard-monthly',
      true,
      1500,
    )
    await expect(resultPromise).resolves.toStrictEqual(result)
  })

  it('updates the open dialog with fresh values and lets a retry succeed after amount drift', async () => {
    hasOtherMembers.value = true
    previewDowngrade.mockResolvedValue({
      preview: {
        allowed: true,
        transition_type: 'downgrade',
        cost_today_cents: 1500,
      },
      requiresReactivationConfirmation: true,
    })
    downgradeToPersonal.mockRejectedValueOnce(
      new ReactivationAmountChangedError({ cost_today_cents: 2000 }),
    )
    const result = {
      preview: { allowed: true, transition_type: 'downgrade' },
      response: { billing_op_id: 'op-retry-amount', status: 'subscribed' },
    }
    downgradeToPersonal.mockResolvedValueOnce(result)

    const resultPromise =
      useBillingDialogs().showDowngradeToPersonalDialog(options)
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledOnce(),
    )
    const [args] = vi.mocked(
      useDialogStore().showDialog<Component, typeof DowngradeContent>,
    ).mock.calls[0]
    assert(args.props)
    assert(typeof args.props.onConfirm === 'function')
    expect(args.props.chargeCents).toBe(1500)

    await expect(
      args.props.onConfirm('standard-monthly', true),
    ).rejects.toThrow(ReactivationAmountChangedError)

    expect(useDialogStore().updateDialog).toHaveBeenCalledWith({
      key: 'downgrade-remove-members',
      contentProps: { requiresReactivation: true, chargeCents: 2000 },
    })
    expect(downgradeToPersonal).toHaveBeenNthCalledWith(
      1,
      'standard-monthly',
      true,
      1500,
    )

    await args.props.onConfirm('standard-monthly', true)

    expect(downgradeToPersonal).toHaveBeenNthCalledWith(
      2,
      'standard-monthly',
      true,
      2000,
    )
    await expect(resultPromise).resolves.toStrictEqual(result)
  })

  it('returns null when the confirmation is removed without closing', async () => {
    hasOtherMembers.value = true

    const resultPromise =
      useBillingDialogs().showDowngradeToPersonalDialog(options)
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledOnce(),
    )

    useDialogStore().dialogStack = []

    await expect(resultPromise).resolves.toBeNull()
  })

  it('toasts and does not rethrow when the fast-path downgrade fails', async () => {
    downgradeToPersonal.mockRejectedValue(new Error('Outstanding balance'))

    await useBillingDialogs().showDowngradeToPersonalDialog(options)

    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        description: 'Outstanding balance',
        kind: 'error',
        title: 'subscription.downgrade.failed',
      }),
    ])
    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
  })

  it('toasts and aborts when the member refresh fails', async () => {
    hasOtherMembers.value = true
    refreshMembers.mockRejectedValue(new Error('network'))

    await useBillingDialogs().showDowngradeToPersonalDialog(options)

    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        description: 'network',
        kind: 'error',
        title: 'subscription.downgrade.failed',
      }),
    ])
    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
    expect(downgradeToPersonal).not.toHaveBeenCalled()
  })

  it('toasts and aborts when the preview fails', async () => {
    previewDowngrade.mockRejectedValue(new Error('Outstanding balance'))

    await useBillingDialogs().showDowngradeToPersonalDialog(options)

    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        description: 'Outstanding balance',
        kind: 'error',
        title: 'subscription.downgrade.failed',
      }),
    ])
    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
    expect(downgradeToPersonal).not.toHaveBeenCalled()
  })
})
