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
import { useAutoTopUpTaxFacts } from '@/platform/billing/composables/useAutoTopUpTaxFacts'
import { useBillingAutoTopUpCard } from '@/platform/billing/composables/useBillingAutoTopUpCard'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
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
  shownSkippedReloadId: MaybeRefOrGetter<string | undefined>,
) {
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const workspace = useWorkspaceIdentity()
  const autoTopUp = useBillingAutoTopUpCard()
  const { skippedReload } = useAutoTopUpTaxFacts()

  const state = shallowRef<BillingAddressCorrection>({
    kind: 'hidden',
    workspaceId: workspace.activeWorkspaceId,
  })

  let readGeneration = 0
  let launchGeneration = 0
  let pendingTab: BillingTab | null = null
  let stepSpent = false
  let verifiedSkipId: string | undefined

  const correctableSkipId = computed(() =>
    skippedReload.value?.action === 'update_billing_address'
      ? skippedReload.value.id
      : undefined,
  )

  function skipIsCorrectable(skippedReloadId: string): boolean {
    return pendingServerFact(
      'BE-30172',
      skippedReloadId === correctableSkipId.value &&
        skippedReloadId === toValue(shownSkippedReloadId),
    )
  }

  const offered = computed(() => {
    const current = state.value
    if (current.kind !== 'required') return null
    const { skippedReloadId } = current
    return skippedReloadId === undefined || skipIsCorrectable(skippedReloadId)
      ? current
      : null
  })

  const skipOutOfStep = computed(() => {
    const current = state.value
    return (
      current.kind === 'required' &&
      current.launch === 'idle' &&
      current.skippedReloadId !== undefined &&
      flags.autoTopUpTaxNoticeEnabled &&
      autoTopUp.isReady.value &&
      current.skippedReloadId !== correctableSkipId.value
    )
  })

  function dispatch(event: BillingAddressCorrectionEvent) {
    const before = state.value
    state.value = reduceBillingAddressCorrection(before, event)
    if (before.kind !== 'corrected' && state.value.kind === 'corrected') {
      verifiedSkipId = toValue(shownSkippedReloadId)
      toast.success(t(`${k}.updated`))
    }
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
    const read = await port.readStatus(workspaceId)
    if (generation !== readGeneration) return
    const before = state.value
    if (before.kind === 'required' && before.launch === 'opened')
      useTelemetry()?.trackBillingAddressCorrectionReturned({
        workspace_id: workspaceId,
        status: returnStatus(read.status),
      })
    dispatch({ type: 'statusRead', workspaceId, read })
  }

  async function refreshWithSettings() {
    const { workspaceId } = state.value
    stepSpent = true
    await refresh()
    if (state.value.workspaceId === workspaceId) await autoTopUp.reread()
  }

  async function bringSkipInStep() {
    if (skipOutOfStep.value && !stepSpent) await refreshWithSettings()
  }

  async function refreshOnReturn() {
    const current = state.value
    if (current.kind === 'required' && current.launch === 'opened')
      return refreshWithSettings()
    stepSpent = true
    await refresh()
    stepSpent = false
    await bringSkipInStep()
  }

  async function open() {
    const current = offered.value
    if (!flags.billingAddressCorrectionEnabled) return
    if (!current || current.launch === 'opening') return
    const { workspaceId, skippedReloadId } = current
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
      skippedReloadId,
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
    await (session.reason === 'conflict' ? refreshWithSettings() : refresh())
  }

  watch(
    () => workspace.activeWorkspaceId,
    (workspaceId) => {
      abandonPendingWork()
      stepSpent = false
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
    () => offered.value?.workspaceId,
    (workspaceId) => {
      if (workspaceId)
        useTelemetry()?.trackBillingAddressCorrectionShown({
          workspace_id: workspaceId,
        })
    },
  )
  watch(
    () =>
      state.value.kind === 'corrected' &&
      toValue(shownSkippedReloadId) === verifiedSkipId
        ? state.value.workspaceId
        : (offered.value?.workspaceId ?? null),
    setBillingAddressEditorWorkspace,
    { immediate: true },
  )
  watch(
    () => state.value.kind === 'required' && state.value.launch === 'opened',
    (opened) => autoTopUp.holdReturnRefresh(opened),
  )
  watch(skipOutOfStep, () => void bringSkipInStep())
  onScopeDispose(() => {
    setBillingAddressEditorWorkspace(null)
    autoTopUp.holdReturnRefresh(false)
  })
  onMounted(() => void refresh())
  onScopeDispose(registerRefreshOnReturn(refreshOnReturn))
  onScopeDispose(abandonPendingWork)

  const view = computed<BillingBannerView | null>(() =>
    offered.value
      ? {
          kind: 'billingAddress',
          title: t(`${k}.title`),
          body: t(
            toValue(shownSkippedReloadId) !== undefined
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
