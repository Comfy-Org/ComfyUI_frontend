import { useRouter } from 'vue-router'
import type { LocationQuery, LocationQueryRaw } from 'vue-router'

import { useAssetsUrlLoader } from '@/platform/assets/composables/useAssetsUrlLoader'
import { usePricingTableUrlLoader } from '@/platform/billing/subscription/composables/usePricingTableUrlLoader'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { useTopUpUrlLoader } from '@/platform/billing/subscription/composables/useTopUpUrlLoader'
import {
  BILLING_WEB_RETURN_PARAMS,
  STRIPE_RETURN_PARAMS
} from '@/platform/billing/subscription/utils/paymentReturnUrl'
import { isCloud } from '@/platform/distribution/types'
import {
  forgetPaymentLinkWorkspace,
  isPaymentLinkWorkspaceRefused,
  rememberPaymentLinkWorkspace
} from '@/platform/billing/subscription/utils/paymentLinkWorkspace'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { useLocalHandoffUrlLoader } from '@/platform/openOnCloud/composables/useLocalHandoffUrlLoader'
import { LOCAL_HANDOFF_PARAM } from '@/platform/openOnCloud/localHandoffProtocol'
import { useSettingsUrlLoader } from '@/platform/settings/composables/useSettingsUrlLoader'
import { useWorkflowLinkUrlLoader } from '@/platform/workflow/management/composables/useWorkflowLinkUrlLoader'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useCreateWorkspaceUrlLoader } from '@/platform/account/composables/useCreateWorkspaceUrlLoader'
import { useDeploymentUrlLoader } from '@/platform/workspace/composables/useDeploymentUrlLoader'
import { useInviteUrlLoader } from '@/platform/account/composables/useInviteUrlLoader'
import { useWorkspaceUrlLoader } from '@/platform/workspace/composables/useWorkspaceUrlLoader'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

interface UrlActionStep {
  readonly failureLogMessage: string
  readonly run: () => Promise<boolean | void> | boolean | void
}

type UrlActionLoaders = {
  workflowLinkUrlLoader: ReturnType<typeof useWorkflowLinkUrlLoader> | null
  deploymentUrlLoader: ReturnType<typeof useDeploymentUrlLoader> | null
  workspaceUrlLoader: ReturnType<typeof useWorkspaceUrlLoader> | null
  inviteUrlLoader: ReturnType<typeof useInviteUrlLoader> | null
  createWorkspaceUrlLoader: ReturnType<
    typeof useCreateWorkspaceUrlLoader
  > | null
  pricingTableUrlLoader: ReturnType<typeof usePricingTableUrlLoader> | null
  topUpUrlLoader: ReturnType<typeof useTopUpUrlLoader> | null
  settingsUrlLoader: ReturnType<typeof useSettingsUrlLoader> | null
  assetsUrlLoader: ReturnType<typeof useAssetsUrlLoader> | null
  localHandoffUrlLoader: ReturnType<typeof useLocalHandoffUrlLoader> | null
}

const HANDLED_PARAMS = [
  'workspace',
  'deployment',
  'workflows',
  'invite',
  'create_workspace',
  'pricing',
  'stop',
  'cycle',
  'topup',
  'settings',
  'assets',
  LOCAL_HANDOFF_PARAM,
  ...STRIPE_RETURN_PARAMS,
  ...BILLING_WEB_RETURN_PARAMS
]

function deploymentLinkSteps(
  loader: UrlActionLoaders['deploymentUrlLoader']
): UrlActionStep[] {
  if (!loader) return []
  return [
    {
      failureLogMessage: 'Failed to open deployment from URL:',
      run: () => loader.loadDeploymentFromUrl()
    }
  ]
}

function workflowLinkSteps(
  loader: UrlActionLoaders['workflowLinkUrlLoader']
): UrlActionStep[] {
  if (!loader) return []
  return [
    {
      failureLogMessage: 'Failed to open the linked workflow from URL:',
      run: async () => {
        await loader.openWorkflowLinkFromUrl(true)
      }
    }
  ]
}

function sweptWorkflowLinkParams(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  query: LocationQuery
): string[] {
  if (!loader) return []
  const stashed = getPreservedQueryParam(
    PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
    'workflowId'
  )
  if (stashed !== undefined && loader.isLinkSettled(stashed))
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID)
  return 'workflowId' in query && loader.isLinkSettled(query.workflowId)
    ? ['workflowId']
    : []
}

function sweepStep(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  router: ReturnType<typeof useRouter>
): UrlActionStep {
  return {
    failureLogMessage: 'Failed to clear handled deep-link params from the URL:',
    run: async () => {
      clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOWS)
      forgetPaymentLinkWorkspace()
      const query = { ...router.currentRoute.value.query }
      const params = [
        ...HANDLED_PARAMS.filter((param) => param in query),
        ...sweptWorkflowLinkParams(loader, query)
      ]
      if (params.length === 0) return
      for (const param of params) delete query[param]
      await router.replace({ query })
    }
  }
}

const PAYMENT_LINK_NAMESPACES = [
  PRESERVED_QUERY_NAMESPACES.WORKSPACE,
  PRESERVED_QUERY_NAMESPACES.TOPUP,
  PRESERVED_QUERY_NAMESPACES.PRICING
]

function rememberPaymentLinkStep(
  router: ReturnType<typeof useRouter>
): UrlActionStep {
  return {
    failureLogMessage: 'Failed to remember the workspace a payment link names:',
    run: () => {
      const query = PAYMENT_LINK_NAMESPACES.reduce<LocationQueryRaw>(
        (merged, namespace) => {
          hydratePreservedQuery(namespace)
          return mergePreservedQueryIntoQuery(namespace, merged) ?? merged
        },
        router.currentRoute.value.query
      )
      rememberPaymentLinkWorkspace(query)
    }
  }
}

function deferredToNewerLink(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  steps: UrlActionStep[]
): UrlActionStep[] {
  if (!loader) return steps
  return steps.map(({ failureLogMessage, run }) => ({
    failureLogMessage,
    run: () => (loader.hasLinkInFlight() ? undefined : run())
  }))
}

function buildUrlActionSteps(
  loaders: UrlActionLoaders,
  router: ReturnType<typeof useRouter>,
  activeWorkspaceId: () => string | undefined
): UrlActionStep[] {
  const paymentLinkGate = () => ({
    workspaceLinkRefused: isPaymentLinkWorkspaceRefused(activeWorkspaceId())
  })
  const steps = [
    rememberPaymentLinkStep(router),
    ...deploymentLinkSteps(loaders.deploymentUrlLoader)
  ]

  if (loaders.workspaceUrlLoader) {
    const loader = loaders.workspaceUrlLoader
    steps.push({
      failureLogMessage: 'Failed to load workspace from URL:',
      run: () => loader.loadWorkspaceFromUrl()
    })
  }
  steps.push(...workflowLinkSteps(loaders.workflowLinkUrlLoader))

  const laterSteps: UrlActionStep[] = []
  if (loaders.inviteUrlLoader) {
    const loader = loaders.inviteUrlLoader
    laterSteps.push({
      failureLogMessage: 'Failed to load invite from URL:',
      run: () => loader.loadInviteFromUrl()
    })
  }
  if (loaders.createWorkspaceUrlLoader) {
    const loader = loaders.createWorkspaceUrlLoader
    laterSteps.push({
      failureLogMessage: 'Failed to load create workspace from URL:',
      run: () => loader.loadCreateWorkspaceFromUrl()
    })
  }
  if (loaders.pricingTableUrlLoader) {
    const loader = loaders.pricingTableUrlLoader
    laterSteps.push({
      failureLogMessage: 'Failed to load pricing table from URL:',
      run: () => loader.loadPricingTableFromUrl(paymentLinkGate())
    })
  }
  if (loaders.topUpUrlLoader) {
    const loader = loaders.topUpUrlLoader
    laterSteps.push({
      failureLogMessage: 'Failed to load top-up dialog from URL:',
      run: () => loader.loadTopUpFromUrl(paymentLinkGate())
    })
  }
  if (loaders.settingsUrlLoader) {
    const loader = loaders.settingsUrlLoader
    laterSteps.push({
      failureLogMessage: 'Failed to load settings panel from URL:',
      run: () => loader.loadSettingsFromUrl()
    })
  }
  if (loaders.assetsUrlLoader) {
    const loader = loaders.assetsUrlLoader
    laterSteps.push({
      failureLogMessage: 'Failed to open assets panel from URL:',
      run: () => loader.loadAssetsFromUrl()
    })
  }
  if (loaders.localHandoffUrlLoader) {
    const loader = loaders.localHandoffUrlLoader
    laterSteps.push({
      failureLogMessage: 'Failed to open the workflow handed over from local:',
      run: () => loader.loadLocalHandoffFromUrl()
    })
  }
  laterSteps.push(sweepStep(loaders.workflowLinkUrlLoader, router))

  return [
    ...steps,
    ...deferredToNewerLink(loaders.workflowLinkUrlLoader, laterSteps)
  ]
}

async function runUrlActionSteps(steps: UrlActionStep[]): Promise<boolean> {
  for (const step of steps) {
    try {
      if (await step.run()) return true
    } catch (error) {
      console.error(`[UrlActionLoaders] ${step.failureLogMessage}`, error)
    }
  }
  return false
}

function schedulePendingCheckoutRecovery(
  subscriptionDialog: ReturnType<typeof useSubscriptionDialog> | null
) {
  if (!subscriptionDialog) return

  void (async () => subscriptionDialog.resumePendingPricingFlow())().catch(
    (error) => {
      reportError(error, {
        surface: 'platform',
        errorType: 'billing_pending_checkout_resume_failure'
      })
    }
  )
}

function useIfCloud<T>(create: () => T): T | null {
  return isCloud ? create() : null
}

export function useUrlActionLoaders() {
  const router = useRouter()

  const workflowLinkUrlLoader = useIfCloud(useWorkflowLinkUrlLoader)
  const deploymentUrlLoader = useIfCloud(useDeploymentUrlLoader)
  const workspaceUrlLoader = useIfCloud(useWorkspaceUrlLoader)
  const inviteUrlLoader = useIfCloud(useInviteUrlLoader)
  const createWorkspaceUrlLoader = useIfCloud(useCreateWorkspaceUrlLoader)
  const pricingTableUrlLoader = useIfCloud(usePricingTableUrlLoader)
  const topUpUrlLoader = useIfCloud(useTopUpUrlLoader)
  const settingsUrlLoader = useIfCloud(useSettingsUrlLoader)
  const assetsUrlLoader = useIfCloud(useAssetsUrlLoader)
  const localHandoffUrlLoader = useIfCloud(useLocalHandoffUrlLoader)
  const subscriptionDialog = useIfCloud(useSubscriptionDialog)
  const workspaceStore = useIfCloud(useTeamWorkspaceStore)

  const steps = isCloud
    ? buildUrlActionSteps(
        {
          workflowLinkUrlLoader,
          deploymentUrlLoader,
          workspaceUrlLoader,
          inviteUrlLoader,
          createWorkspaceUrlLoader,
          pricingTableUrlLoader,
          topUpUrlLoader,
          settingsUrlLoader,
          assetsUrlLoader,
          localHandoffUrlLoader
        },
        router,
        () => workspaceStore?.activeWorkspace?.id
      )
    : []

  async function runUrlActionLoaders() {
    const reloading = await runUrlActionSteps(steps)
    if (reloading) return
    schedulePendingCheckoutRecovery(subscriptionDialog)
  }

  return { runUrlActionLoaders }
}
