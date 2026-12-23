import type { BillingBannerView } from '@comfyorg/account-ui/billing'
import { useTelemetry } from '@comfyorg/telemetry'
import type { BillingAddressReturnStatus } from '@comfyorg/telemetry/types'
import {
  computed,
  onMounted,
  onScopeDispose,
  shallowRef,
  toValue,
  watch,
} from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { reduceBillingAddressCorrection } from '@/platform/billing/billingAddress/billingAddressCorrection'
import type {
  BillingAddressCorrection,
  BillingAddressCorrectionEvent,
  BillingAddressStatus,
} from '@/platform/billing/billingAddress/billingAddressCorrection'
import { setBillingAddressEditorWorkspace } from '@/platform/billing/billingAddress/billingAddressEditor'
import type { BillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import type { BillingTab } from '@/platform/billing/billingTab'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

const k = 'workspacePanel.billingStatus.billingAddress'

function billingSettingsUrl(workspaceId: string): string {
  const url = new URL('/', window.location.origin)
  url.searchParams.set('settings', 'plan-credits')
  url.searchParams.set('workspace', workspaceId)
  return url.href
}

function returnStatus(
  status: BillingAddressStatus,
): BillingAddressReturnStatus {
  return status === 'unavailable' ? 'unconfirmed' : status
}

/** The owner's Stripe billing address banner for the active workspace: served status, Stripe handoff and re-read on return. */
export function useBillingAddressCorrection(
  port: BillingAddressPort,
  autoTopUpSkipped: MaybeRefOrGetter<boolean>,
) {
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const workspace = useWorkspaceIdentity()

  const state = shallowRef<BillingAddressCorrection>({
    kind: 'hidden',
    workspaceId: workspace.activeWorkspaceId,
  })

  let readGeneration = 0
  let launchGeneration = 0
  let pendingTab: BillingTab | null = null

  function dispatch(event: BillingAddressCorrectionEvent) {
    const before = state.value
    state.value = reduceBillingAddressCorrection(before, event)
    if (
      state.value.kind === 'required' &&
      (before.kind !== 'required' ||
        before.workspaceId !== state.value.workspaceId)
    )
      useTelemetry()?.trackBillingAddressCorrectionShown({
        workspace_id: state.value.workspaceId,
      })
    if (before.kind !== 'corrected' && state.value.kind === 'corrected')
      toast.success(t(`${k}.updated`))
  }

  function abandonPendingWork() {
    readGeneration++
    launchGeneration++
    pendingTab?.close()
    pendingTab = null
  }

  function isStillOpening(workspaceId: string): boolean {
    const current = state.value
    return (
      current.kind === 'required' &&
      current.workspaceId === workspaceId &&
      current.launch === 'opening'
    )
  }

  async function refresh() {
    const workspaceId = state.value.workspaceId
    if (!flags.billingAddressCorrectionEnabled || !workspaceId) return
    const generation = ++readGeneration
    const status = await port.readStatus(workspaceId)
    if (generation !== readGeneration) return
    const before = state.value
    if (before.kind === 'required' && before.launch === 'opened')
      useTelemetry()?.trackBillingAddressCorrectionReturned({
        workspace_id: workspaceId,
        status: returnStatus(status),
      })
    dispatch({ type: 'statusRead', workspaceId, status })
  }

  async function open() {
    const current = state.value
    if (!flags.billingAddressCorrectionEnabled) return
    if (current.kind !== 'required' || current.launch === 'opening') return
    const { workspaceId } = current
    useTelemetry()?.trackBillingAddressCorrectionClicked({
      workspace_id: workspaceId,
    })
    const tab = reserveBillingTab()
    if (!tab) {
      toast.warning(t('g.warning'), {
        description: t('subscription.billingTabBlocked'),
      })
      return
    }
    readGeneration++
    const generation = ++launchGeneration
    pendingTab?.close()
    pendingTab = tab
    dispatch({ type: 'launchStarted', workspaceId })
    const session = await port.createProfileSession(
      workspaceId,
      billingSettingsUrl(workspaceId),
    )
    if (generation !== launchGeneration) return
    pendingTab = null
    if (!isStillOpening(workspaceId)) {
      tab.close()
      return
    }
    if (session.kind === 'opened') {
      tab.navigate(session.url)
      dispatch({ type: 'launchOpened', workspaceId })
      return
    }
    tab.close()
    useTelemetry()?.trackBillingAddressCorrectionSessionFailed({
      workspace_id: workspaceId,
      reason: session.reason,
    })
    dispatch({ type: 'launchFailed', workspaceId })
    toast.error(t('g.error'), { description: t(`${k}.openFailed`) })
    await refresh()
  }

  watch(
    () => workspace.activeWorkspaceId,
    (workspaceId) => {
      abandonPendingWork()
      dispatch({ type: 'workspaceChanged', workspaceId })
      void refresh()
    },
  )
  watch(
    () => flags.billingAddressCorrectionEnabled,
    (enabled) => {
      abandonPendingWork()
      if (enabled) void refresh()
      else dispatch({ type: 'withdrawn' })
    },
  )
  watch(
    state,
    (current) =>
      setBillingAddressEditorWorkspace(
        current.kind === 'required' ? current.workspaceId : null,
      ),
    { immediate: true },
  )
  onScopeDispose(() => setBillingAddressEditorWorkspace(null))
  onMounted(() => void refresh())
  onScopeDispose(registerRefreshOnReturn(refresh))
  onScopeDispose(abandonPendingWork)

  const view = computed<BillingBannerView | null>(() =>
    state.value.kind === 'required'
      ? {
          kind: 'billingAddress',
          title: t(`${k}.title`),
          body: t(
            toValue(autoTopUpSkipped)
              ? `${k}.autoTopUpSkippedBody`
              : `${k}.body`,
          ),
          action: 'updateBillingAddress',
        }
      : null,
  )
  const opening = computed(
    () => state.value.kind === 'required' && state.value.launch === 'opening',
  )

  return { view, opening, open }
}
