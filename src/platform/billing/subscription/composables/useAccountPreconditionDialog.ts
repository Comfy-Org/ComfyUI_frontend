import type { PaymentIntentSource } from '@comfyorg/telemetry/types'

import { useToast } from '@/components/ui/toast/toastStore'
import { getComfyPlatformBaseUrl } from '@/config/comfyApi'
import { t } from '@/i18n'
import { useAuthDialogs } from '@/platform/auth/composables/useAuthDialogs'
import { partnerNodeTokens } from '@/platform/auth/partnerNode/partnerNodeTokens'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import PersonalWalletCreditsDialog from '@/platform/billing/components/PersonalWalletCreditsDialog.vue'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { setOutOfCreditsTopUpResume } from '@/platform/billing/subscription/composables/useTopUpUrlLoader'
import type { AccountPrecondition } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import type { PersonalWalletCredential } from '@/platform/workflowErrors/errorCatalog/runtimeErrorMatcher'
import { useWorkspaceCreditsSource } from '@/platform/workspace/ports/workspaceCreditsSource'
import { useDialogStore } from '@/stores/dialogStore'

const PERSONAL_WALLET_DIALOG_KEY = 'personal-wallet-credits'

interface AccountPreconditionContext {
  /** Node type that triggered the precondition, used as modal context. */
  nodeType?: string
  source?: PaymentIntentSource
  creditsLocked?: boolean
  refusalType?: string
  runRefused?: boolean
  googleSignInRequired?: boolean
}

function subscriptionDialogOptions(context: AccountPreconditionContext) {
  return {
    reason: context.source ?? 'subscription_required',
    ...(context.creditsLocked !== undefined && {
      creditsLocked: context.creditsLocked,
    }),
    ...(context.refusalType && { refusalType: context.refusalType }),
    ...(context.runRefused && { runRefused: true }),
    ...(context.googleSignInRequired && { googleSignInRequired: true }),
  }
}

const REPEAT_SIGN_IN_REFUSAL_WINDOW_MS = 10 * 60 * 1000

let lastSignedInRefusalAt = Number.NEGATIVE_INFINITY

function claimSignedInRetry(): boolean {
  if (!useAuthStore().isAuthenticated) return false
  const now = Date.now()
  const repeated =
    now - lastSignedInRefusalAt < REPEAT_SIGN_IN_REFUSAL_WINDOW_MS
  lastSignedInRefusalAt = now
  return !repeated
}

export function useAccountPreconditionDialog() {
  const { showApiNodesSignInDialog } = useAuthDialogs()
  const { showSubscriptionRequiredDialog, showTopUpCreditsDialog } =
    useBillingDialogs()
  const dialogStore = useDialogStore()

  function closePersonalWalletDialog(): void {
    dialogStore.closeDialog({ key: PERSONAL_WALLET_DIALOG_KEY })
  }

  function showTopUpForExhaustedBalance(
    context: AccountPreconditionContext,
  ): void {
    const { fetchStatus, fetchBalance } = useBillingContext()
    void Promise.allSettled([fetchStatus(), fetchBalance()])
    void showTopUpCreditsDialog({
      isInsufficientCredits: true,
      ...(context.source && { source: context.source }),
    })
  }

  function showPersonalWalletDialog(
    credential: PersonalWalletCredential,
    context: AccountPreconditionContext,
  ): void {
    const creditsSource = useWorkspaceCreditsSource()
    closePersonalWalletDialog()
    dialogStore.showDialog({
      key: PERSONAL_WALLET_DIALOG_KEY,
      component: PersonalWalletCreditsDialog,
      props: {
        credential,
        teamWorkspaces: creditsSource.teamWorkspaces,
        teamApiKeysUrl: `${getComfyPlatformBaseUrl()}/profile/api-keys`,
        onSwitchWorkspace: async (workspaceId: string) => {
          if (await creditsSource.switchWorkspace(workspaceId))
            closePersonalWalletDialog()
        },
        onAddCredits: async () => {
          setOutOfCreditsTopUpResume(true)
          const personalSwitch = await creditsSource.switchToPersonalWorkspace()
          if (personalSwitch === 'reloading') return
          setOutOfCreditsTopUpResume(false)
          if (personalSwitch === 'failed') return
          closePersonalWalletDialog()
          showTopUpForExhaustedBalance(context)
        },
        onClose: closePersonalWalletDialog,
      },
      dialogComponentProps: {
        headless: true,
      },
    })
  }

  async function open(
    precondition: AccountPrecondition,
    context: AccountPreconditionContext = {},
  ): Promise<boolean> {
    switch (precondition) {
      case 'sign_in':
        if (claimSignedInRetry()) {
          void partnerNodeTokens.revokeAll()
          useToast().info(t('apiNodesSignInDialog.sessionRefreshed'), {
            duration: 6000,
          })
          return true
        }
        void showApiNodesSignInDialog(
          context.nodeType ? [context.nodeType] : [],
        )
        return true
      case 'subscription':
        return showSubscriptionRequiredDialog(
          subscriptionDialogOptions(context),
        )
      case 'credits':
        showTopUpForExhaustedBalance(context)
        return true
      case 'personal_wallet_session':
        showPersonalWalletDialog('session', context)
        return true
      case 'personal_wallet_api_key':
        showPersonalWalletDialog('api_key', context)
        return true
    }
  }

  return { open }
}
