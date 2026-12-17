import type { BillingBannerView } from '@comfyorg/account-ui/billing'
import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { reduceBillingAddressCorrection } from '@/platform/billing/billingAddress/billingAddressCorrection'
import type {
  BillingAddressCorrection,
  BillingAddressCorrectionEvent
} from '@/platform/billing/billingAddress/billingAddressCorrection'
import type { BillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const k = 'workspacePanel.billingStatus.billingAddress'

function billingSettingsUrl(workspaceId: string): string {
  const url = new URL('/', window.location.origin)
  url.searchParams.set('settings', 'plan-credits')
  url.searchParams.set('workspace', workspaceId)
  return url.href
}

/** The owner's Stripe billing address banner for the active workspace: served status, Stripe handoff and re-read on return. */
export function useBillingAddressCorrection(port: BillingAddressPort) {
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const workspaceStore = useTeamWorkspaceStore()

  const state = shallowRef<BillingAddressCorrection>({
    kind: 'hidden',
    workspaceId: workspaceStore.activeWorkspaceId
  })

  function dispatch(event: BillingAddressCorrectionEvent) {
    const before = state.value
    state.value = reduceBillingAddressCorrection(before, event)
    if (before.kind !== 'corrected' && state.value.kind === 'corrected')
      toast.success(t(`${k}.updated`))
  }

  async function refresh() {
    const workspaceId = state.value.workspaceId
    if (!flags.billingAddressCorrectionEnabled || !workspaceId) return
    const status = await port.readStatus(workspaceId)
    dispatch({ type: 'statusRead', workspaceId, status })
  }

  async function open() {
    const current = state.value
    if (current.kind !== 'required' || current.launch === 'opening') return
    const { workspaceId } = current
    const tab = reserveBillingTab()
    if (!tab) {
      toast.warning(t('g.warning'), {
        description: t('subscription.billingTabBlocked')
      })
      return
    }
    dispatch({ type: 'launchStarted', workspaceId })
    const url = await port.createProfileSession(
      workspaceId,
      billingSettingsUrl(workspaceId)
    )
    if (url && state.value.workspaceId === workspaceId) {
      tab.navigate(url)
      dispatch({ type: 'launchOpened', workspaceId })
      return
    }
    tab.close()
    dispatch({ type: 'launchFailed', workspaceId })
    if (state.value.workspaceId !== workspaceId) return
    toast.error(t('g.error'), { description: t(`${k}.openFailed`) })
    await refresh()
  }

  watch(
    () => workspaceStore.activeWorkspaceId,
    (workspaceId) => {
      dispatch({ type: 'workspaceChanged', workspaceId })
      void refresh()
    }
  )
  onMounted(() => void refresh())
  onScopeDispose(registerRefreshOnReturn(refresh))

  const view = computed<BillingBannerView | null>(() =>
    state.value.kind === 'required'
      ? {
          kind: 'billingAddress',
          title: t(`${k}.title`),
          body: t(`${k}.body`),
          action: 'updateBillingAddress'
        }
      : null
  )
  const opening = computed(
    () => state.value.kind === 'required' && state.value.launch === 'opening'
  )

  return { view, opening, open }
}
