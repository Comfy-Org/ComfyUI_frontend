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
import { useProjectWorkflowUrlLoader } from '@/platform/workspace/projects/useProjectWorkflowUrlLoader'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

interface UrlActionStep {
  /** What the loader does, for the failure log — not shown to the customer. */
  readonly failureMessage: string
  /** `true` means a reload is already in flight: the loop must stop, since
   * `location.reload()` doesn't halt the current script and a later step's
   * own URL cleanup could otherwise land on the still-live page. */
  readonly run: () => Promise<boolean | void> | boolean | void
}

type UrlActionLoaders = {
  workflowLinkUrlLoader: ReturnType<typeof useWorkflowLinkUrlLoader> | null
  deploymentUrlLoader: ReturnType<typeof useDeploymentUrlLoader> | null
  workspaceUrlLoader: ReturnType<typeof useWorkspaceUrlLoader> | null
  projectWorkflowUrlLoader: ReturnType<
    typeof useProjectWorkflowUrlLoader
  > | null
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

/**
 * Every param a loader below consumes, stripped centrally as a backstop. Most
 * loaders fire their own cleanup replace without waiting for it, so with two
 * deep links in one URL the later navigation can cancel the earlier one and
 * leave its param behind; this sweep removes whatever survived once every
 * loader has had its turn. The Stripe ones are already gone from the address
 * bar by then, but only through `history.replaceState`, which leaves the
 * router's own query holding them — so a replace built from that query would
 * hand them back. `workspace` is included too: its own strip catches a
 * rejected `router.replace` and returns normally, so a failed strip needs
 * this backstop rather than leaving the link live with no retry. A
 * successful switch reloads the page and stops the loop before this step
 * runs, so it never re-strips a live workspace switch. `deployment` likewise:
 * the deployment link keeps both params only across its own switch reload,
 * which also stops the loop first. `workflows` is opened at boot, which keeps
 * it (and its preserved-query stash) beside a deployment link for the boot
 * after the pick's reload; a link that did not reload ends here, stash too.
 */
const HANDLED_PARAMS = [
  'workspace',
  'project',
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
      failureMessage: 'Failed to open deployment from URL:',
      run: () => loader.loadDeploymentFromUrl()
    }
  ]
}

interface ProjectLinkIdentity {
  readonly project: string
  readonly workflowId: string | undefined
}

const MAX_PROJECT_LINK_PASSES = 3

function currentWorkflowId(
  router: ReturnType<typeof useRouter>
): string | undefined {
  const raw = router.currentRoute.value.query.workflowId
  if (typeof raw === 'string') return raw
  return getPreservedQueryParam(
    PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
    'workflowId'
  )
}

function readActiveProjectLink(
  router: ReturnType<typeof useRouter>
): ProjectLinkIdentity | null {
  const query = router.currentRoute.value.query
  if ('project' in query) {
    return {
      project: String(query.project ?? ''),
      workflowId:
        typeof query.workflowId === 'string' ? query.workflowId : undefined
    }
  }
  if ('workflowId' in query) return null
  const stashedProject = getPreservedQueryParam(
    PRESERVED_QUERY_NAMESPACES.PROJECT,
    'project'
  )
  if (stashedProject === undefined) return null
  return {
    project: stashedProject,
    workflowId: getPreservedQueryParam(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      'workflowId'
    )
  }
}

function isSameProjectLink(
  a: ProjectLinkIdentity | null,
  b: ProjectLinkIdentity | null
): boolean {
  return (
    a !== null &&
    b !== null &&
    a.project === b.project &&
    a.workflowId === b.workflowId
  )
}

function projectWorkflowSteps(
  loader: UrlActionLoaders['projectWorkflowUrlLoader'],
  router: ReturnType<typeof useRouter>,
  onHandled: (link: ProjectLinkIdentity) => void
): UrlActionStep[] {
  if (!loader) return []
  return [
    {
      failureMessage: 'Failed to open the linked project workflow from URL:',
      run: async () => {
        for (let pass = 0; pass < MAX_PROJECT_LINK_PASSES; pass++) {
          const activeLink = readActiveProjectLink(router)
          if (!activeLink) {
            if (pass === 0) await loader.loadProjectWorkflowFromUrl()
            return
          }
          const handled = await loader.loadProjectWorkflowFromUrl()
          if (!handled) return
          const nextLink = readActiveProjectLink(router)
          if (!nextLink || isSameProjectLink(activeLink, nextLink)) {
            onHandled(activeLink)
            return
          }
        }
      }
    }
  ]
}

function workflowLinkSteps(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  router: ReturnType<typeof useRouter>,
  handledProjectLink: () => ProjectLinkIdentity | null
): UrlActionStep[] {
  if (!loader) return []
  return [
    {
      failureMessage: 'Failed to open the linked workflow from URL:',
      run: async () => {
        if (readActiveProjectLink(router)) return
        const handled = handledProjectLink()
        if (
          handled?.workflowId !== undefined &&
          currentWorkflowId(router) === handled.workflowId
        ) {
          return
        }
        await loader.openWorkflowLinkFromUrl(true)
      }
    }
  ]
}

function sweptWorkflowLinkParams(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  query: LocationQuery,
  handledWorkflowId: string | undefined
): string[] {
  const stashed = getPreservedQueryParam(
    PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
    'workflowId'
  )
  if (
    stashed !== undefined &&
    ((handledWorkflowId !== undefined && stashed === handledWorkflowId) ||
      loader?.isLinkSettled(stashed))
  ) {
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID)
  }
  if (
    'workflowId' in query &&
    ((handledWorkflowId !== undefined &&
      query.workflowId === handledWorkflowId) ||
      loader?.isLinkSettled(query.workflowId))
  ) {
    return ['workflowId']
  }
  return []
}

function sweepStep(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  router: ReturnType<typeof useRouter>,
  handledProjectLink: () => ProjectLinkIdentity | null
): UrlActionStep {
  return {
    failureMessage: 'Failed to clear handled deep-link params from the URL:',
    run: async () => {
      clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOWS)
      forgetPaymentLinkWorkspace()
      const query = { ...router.currentRoute.value.query }
      const activeProjectLink = readActiveProjectLink(router)
      const handled = handledProjectLink()
      const keepUnhandledProjectLink =
        activeProjectLink !== null &&
        !isSameProjectLink(activeProjectLink, handled)
      const handledParams = HANDLED_PARAMS.filter(
        (param) =>
          param in query && (!keepUnhandledProjectLink || param !== 'project')
      )
      const workflowParams = keepUnhandledProjectLink
        ? []
        : sweptWorkflowLinkParams(loader, query, handled?.workflowId)
      const params = [...handledParams, ...workflowParams]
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
    failureMessage: 'Failed to remember the workspace a payment link names:',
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
  return steps.map(({ failureMessage, run }) => ({
    failureMessage,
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

  let projectHandledLink: ProjectLinkIdentity | null = null
  const handledProjectLink = () => projectHandledLink

  if (loaders.workspaceUrlLoader) {
    const loader = loaders.workspaceUrlLoader
    steps.push({
      failureMessage: 'Failed to load workspace from URL:',
      run: () => loader.loadWorkspaceFromUrl()
    })
  }
  steps.push(
    ...projectWorkflowSteps(
      loaders.projectWorkflowUrlLoader,
      router,
      (link) => {
        projectHandledLink = link
      }
    ),
    ...workflowLinkSteps(
      loaders.workflowLinkUrlLoader,
      router,
      handledProjectLink
    )
  )

  const laterSteps: UrlActionStep[] = []
  if (loaders.inviteUrlLoader) {
    const loader = loaders.inviteUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load invite from URL:',
      run: () => loader.loadInviteFromUrl()
    })
  }
  if (loaders.createWorkspaceUrlLoader) {
    const loader = loaders.createWorkspaceUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load create workspace from URL:',
      run: () => loader.loadCreateWorkspaceFromUrl()
    })
  }
  if (loaders.pricingTableUrlLoader) {
    const loader = loaders.pricingTableUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load pricing table from URL:',
      run: () => loader.loadPricingTableFromUrl(paymentLinkGate())
    })
  }
  if (loaders.topUpUrlLoader) {
    const loader = loaders.topUpUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load top-up dialog from URL:',
      run: () => loader.loadTopUpFromUrl(paymentLinkGate())
    })
  }
  if (loaders.settingsUrlLoader) {
    const loader = loaders.settingsUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load settings panel from URL:',
      run: () => loader.loadSettingsFromUrl()
    })
  }
  if (loaders.assetsUrlLoader) {
    const loader = loaders.assetsUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to open assets panel from URL:',
      run: () => loader.loadAssetsFromUrl()
    })
  }
  if (loaders.localHandoffUrlLoader) {
    const loader = loaders.localHandoffUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to open the workflow handed over from local:',
      run: () => loader.loadLocalHandoffFromUrl()
    })
  }
  laterSteps.push(
    sweepStep(loaders.workflowLinkUrlLoader, router, handledProjectLink)
  )

  return [
    ...steps,
    ...deferredToNewerLink(loaders.workflowLinkUrlLoader, laterSteps)
  ]
}

/**
 * Runs each step in order; one loader's failure never blocks the rest. Stops
 * immediately when a step reports a reload already in flight — no further
 * step's URL cleanup should run on a page that's about to be torn down.
 * Returns whether a reload is in flight, so the caller can skip work that
 * would otherwise run against the workspace the app is switching away from.
 */
async function runUrlActionSteps(steps: UrlActionStep[]): Promise<boolean> {
  for (const step of steps) {
    try {
      if (await step.run()) return true
    } catch (error) {
      console.error(`[UrlActionLoaders] ${step.failureMessage}`, error)
    }
  }
  return false
}

/**
 * Reopens a checkout that was interrupted by a redirect payment. Called from
 * `onMounted`, not during workspace init, so the first-run and Templates
 * overlays are already settled and the recovered dialog is reachable.
 * Deliberately not awaited: the resume only settles once the recovered
 * operation reaches a terminal status, which for an abandoned checkout can
 * take hours, and the boot chain (emit('ready'), the tour, telemetry) must
 * not wait on it.
 */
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

/** Calls a composable only on the cloud distribution; `null` off it. */
function useIfCloud<T>(create: () => T): T | null {
  return isCloud ? create() : null
}

/**
 * Aggregates the query-param "deep link" loaders the cloud app checks on mount
 * (`?deployment`, `?workspace`, `?workflowId`, `?invite`, `?create_workspace`, `?pricing`,
 * `?topup`, `?settings`, `?assets`), then recovers an interrupted checkout. The loaders
 * are instantiated in setup so their `useRoute`/`useRouter` resolve; call
 * `runUrlActionLoaders()` from `onMounted` once the app is ready.
 */
export function useUrlActionLoaders() {
  const router = useRouter()

  const workflowLinkUrlLoader = useIfCloud(useWorkflowLinkUrlLoader)
  const deploymentUrlLoader = useIfCloud(useDeploymentUrlLoader)
  const workspaceUrlLoader = useIfCloud(useWorkspaceUrlLoader)
  const projectWorkflowUrlLoader = useIfCloud(useProjectWorkflowUrlLoader)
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
          projectWorkflowUrlLoader,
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
    // A switch reload is already in flight: activeWorkspaceId and its auth
    // context are already stale, so starting recovery here could adopt or
    // poll the old workspace's pending checkout. The next boot, once the
    // reload lands, gets a clean pass at it.
    if (reloading) return
    schedulePendingCheckoutRecovery(subscriptionDialog)
  }

  return { runUrlActionLoaders }
}
