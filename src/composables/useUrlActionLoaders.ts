import { reportError } from '@comfyorg/telemetry/reportError'
import { watch } from 'vue'
import { useRouter } from 'vue-router'
import type { LocationQuery, LocationQueryRaw } from 'vue-router'

import { useCreateWorkspaceUrlLoader } from '@/platform/account/composables/useCreateWorkspaceUrlLoader'
import { useInviteUrlLoader } from '@/platform/account/composables/useInviteUrlLoader'
import { useAssetsUrlLoader } from '@/platform/assets/composables/useAssetsUrlLoader'
import { useAssetWorkflowUrlLoader } from '@/platform/assets/composables/useAssetWorkflowUrlLoader'
import { usePricingTableUrlLoader } from '@/platform/billing/subscription/composables/usePricingTableUrlLoader'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { useTopUpUrlLoader } from '@/platform/billing/subscription/composables/useTopUpUrlLoader'
import {
  forgetPaymentLinkWorkspace,
  isPaymentLinkWorkspaceRefused,
  rememberPaymentLinkWorkspace,
} from '@/platform/billing/subscription/utils/paymentLinkWorkspace'
import {
  BILLING_WEB_RETURN_PARAMS,
  STRIPE_RETURN_PARAMS,
} from '@/platform/billing/subscription/utils/paymentReturnUrl'
import { isCloud } from '@/platform/distribution/types'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { useLocalHandoffUrlLoader } from '@/platform/openOnCloud/composables/useLocalHandoffUrlLoader'
import { LOCAL_HANDOFF_PARAM } from '@/platform/openOnCloud/localHandoffProtocol'
import { useSettingsUrlLoader } from '@/platform/settings/composables/useSettingsUrlLoader'
import { WORKSPACE_SHELL_VERSION_PARAM } from '@/platform/telemetry/workspaceRunEntry'
import { useWorkflowLinkUrlLoader } from '@/platform/workflow/management/composables/useWorkflowLinkUrlLoader'
import { useDeploymentUrlLoader } from '@/platform/workspace/composables/useDeploymentUrlLoader'
import { useWorkspaceUrlLoader } from '@/platform/workspace/composables/useWorkspaceUrlLoader'
import { useProjectWorkflowUrlLoader } from '@/platform/workspace/projects/useProjectWorkflowUrlLoader'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import {
  AGENT_PROMPT_PARAM,
  useAgentPromptUrlLoader,
} from '@/workbench/extensions/agent/composables/agent/useAgentPromptUrlLoader'

interface UrlActionStep {
  /** What the loader does, for the failure log — not shown to the customer. */
  readonly failureMessage: string
  /** `true` means a reload is already in flight: the loop must stop, since
   * `location.reload()` doesn't halt the current script and a later step's
   * own URL cleanup could otherwise land on the still-live page. */
  readonly run: (
    isCurrent?: () => boolean,
  ) => Promise<boolean | void> | boolean | void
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
  assetWorkflowUrlLoader: ReturnType<typeof useAssetWorkflowUrlLoader> | null
  localHandoffUrlLoader: ReturnType<typeof useLocalHandoffUrlLoader> | null
  agentPromptUrlLoader: ReturnType<typeof useAgentPromptUrlLoader> | null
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
  AGENT_PROMPT_PARAM,
  WORKSPACE_SHELL_VERSION_PARAM,
  ...STRIPE_RETURN_PARAMS,
  ...BILLING_WEB_RETURN_PARAMS,
]

function deploymentLinkSteps(
  loader: UrlActionLoaders['deploymentUrlLoader'],
): UrlActionStep[] {
  if (!loader) return []
  return [
    {
      failureMessage: 'Failed to open deployment from URL:',
      run: (isCurrent) => loader.loadDeploymentFromUrl(isCurrent),
    },
  ]
}

interface ProjectLinkIdentity {
  readonly project: string
  readonly workflowId: string | undefined
}

const MAX_PROJECT_LINK_PASSES = 3

function currentWorkflowId(
  router: ReturnType<typeof useRouter>,
): string | undefined {
  const raw = router.currentRoute.value.query.workflowId
  if (typeof raw === 'string') return raw
  return getPreservedQueryParam(
    PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
    'workflowId',
  )
}

function readActiveProjectLink(
  router: ReturnType<typeof useRouter>,
): ProjectLinkIdentity | null {
  const query = router.currentRoute.value.query
  if ('project' in query) {
    return {
      project: String(query.project ?? ''),
      workflowId:
        typeof query.workflowId === 'string' ? query.workflowId : undefined,
    }
  }
  if ('workflowId' in query) return null
  const stashedProject = getPreservedQueryParam(
    PRESERVED_QUERY_NAMESPACES.PROJECT,
    'project',
  )
  if (stashedProject === undefined) return null
  return {
    project: stashedProject,
    workflowId: getPreservedQueryParam(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      'workflowId',
    ),
  }
}

function isSameProjectLink(
  a: ProjectLinkIdentity | null,
  b: ProjectLinkIdentity | null,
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
  hasRetryableDeploymentLink: () => boolean,
  onHandled: (link: ProjectLinkIdentity) => void,
): UrlActionStep[] {
  if (!loader) return []
  return [
    {
      failureMessage: 'Failed to open the linked project workflow from URL:',
      run: async () => {
        if (hasRetryableDeploymentLink()) return
        for (let pass = 0; pass < MAX_PROJECT_LINK_PASSES; pass++) {
          const activeLink = readActiveProjectLink(router)
          if (!activeLink) {
            if (pass === 0) await loader.loadProjectWorkflowFromUrl()
            return
          }
          const outcome = await loader.loadProjectWorkflowFromUrl()
          if (outcome === 'not_handled') return
          if (outcome === 'handled') {
            onHandled(activeLink)
            return
          }
        }
      },
    },
  ]
}

function workflowLinkSteps(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  router: ReturnType<typeof useRouter>,
  hasRetryableDeploymentLink: () => boolean,
  handledProjectLink: () => ProjectLinkIdentity | null,
): UrlActionStep[] {
  if (!loader) return []
  return [
    {
      failureMessage: 'Failed to open the linked workflow from URL:',
      run: async () => {
        if (hasRetryableDeploymentLink() || readActiveProjectLink(router)) {
          return
        }
        const handled = handledProjectLink()
        if (
          handled?.workflowId !== undefined &&
          currentWorkflowId(router) === handled.workflowId
        ) {
          return
        }
        await loader.openWorkflowLinkFromUrl(true)
      },
    },
  ]
}

function sweptWorkflowLinkParams(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  query: LocationQuery,
  handledWorkflowId: string | undefined,
): string[] {
  const stashed = getPreservedQueryParam(
    PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
    'workflowId',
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

const DEPLOYMENT_RETRY_PARAMS = new Set([
  'workspace',
  'deployment',
  'workflows',
])

const LINKED_TEMPLATE_PARAMS = [
  ...DEPLOYMENT_RETRY_PARAMS,
  'template',
  'source',
  'mode',
]

function sweepStep(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  router: ReturnType<typeof useRouter>,
  hasRetryableDeploymentLink: () => boolean,
  isStartupRouteCurrent: () => boolean,
  handledProjectLink: () => ProjectLinkIdentity | null,
): UrlActionStep {
  return {
    failureMessage: 'Failed to clear handled deep-link params from the URL:',
    run: async () => {
      if (!isStartupRouteCurrent()) return
      const retryingDeployment = hasRetryableDeploymentLink()
      if (!retryingDeployment)
        clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOWS)
      forgetPaymentLinkWorkspace()
      const { query: currentQuery, hash } = router.currentRoute.value
      const query = { ...currentQuery }
      const activeProjectLink = readActiveProjectLink(router)
      const handled = handledProjectLink()
      const keepUnhandledProjectLink =
        activeProjectLink !== null &&
        !isSameProjectLink(activeProjectLink, handled)
      const keepProjectParam = retryingDeployment || keepUnhandledProjectLink
      const params = [
        ...HANDLED_PARAMS.filter(
          (param) =>
            param in query &&
            !(retryingDeployment && DEPLOYMENT_RETRY_PARAMS.has(param)) &&
            !(keepProjectParam && param === 'project'),
        ),
        ...(keepProjectParam
          ? []
          : sweptWorkflowLinkParams(loader, query, handled?.workflowId)),
      ]
      if (params.length === 0) return
      for (const param of params) delete query[param]
      await router.replace({ query, hash })
    },
  }
}

const PAYMENT_LINK_NAMESPACES = [
  PRESERVED_QUERY_NAMESPACES.WORKSPACE,
  PRESERVED_QUERY_NAMESPACES.TOPUP,
  PRESERVED_QUERY_NAMESPACES.PRICING,
  PRESERVED_QUERY_NAMESPACES.SETTINGS,
]

const STARTUP_ACTION_NAMESPACES = [
  PRESERVED_QUERY_NAMESPACES.INVITE,
  PRESERVED_QUERY_NAMESPACES.PRICING,
  PRESERVED_QUERY_NAMESPACES.TOPUP,
]

function readStartupActionQuery(query: LocationQuery): LocationQueryRaw {
  return STARTUP_ACTION_NAMESPACES.reduce<LocationQueryRaw>(
    (merged, namespace) => {
      hydratePreservedQuery(namespace)
      return mergePreservedQueryIntoQuery(namespace, merged) ?? merged
    },
    query,
  )
}

function rememberPaymentLinkStep(
  router: ReturnType<typeof useRouter>,
): UrlActionStep {
  return {
    failureMessage: 'Failed to remember the workspace a payment link names:',
    run: () => {
      const query = PAYMENT_LINK_NAMESPACES.reduce<LocationQueryRaw>(
        (merged, namespace) => {
          hydratePreservedQuery(namespace)
          return mergePreservedQueryIntoQuery(namespace, merged) ?? merged
        },
        router.currentRoute.value.query,
      )
      rememberPaymentLinkWorkspace(query)
    },
  }
}

function deferredToNewerLink(
  loader: UrlActionLoaders['workflowLinkUrlLoader'],
  steps: UrlActionStep[],
): UrlActionStep[] {
  if (!loader) return steps
  return steps.map(({ failureMessage, run }) => ({
    failureMessage,
    run: (isCurrent) => (loader.hasLinkInFlight() ? undefined : run(isCurrent)),
  }))
}

async function loadInviteForStartup(
  loader: NonNullable<UrlActionLoaders['inviteUrlLoader']>,
  router: ReturnType<typeof useRouter>,
  isCurrent = () => true,
) {
  let leftInviteEntry = false
  const stopTracking = watch(
    router.currentRoute,
    () => {
      if (!isCurrent()) leftInviteEntry = true
    },
    { flush: 'sync' },
  )
  try {
    await loader.loadInviteFromUrl(() => !leftInviteEntry && isCurrent())
  } finally {
    stopTracking()
  }
}

function buildUrlActionSteps(
  loaders: UrlActionLoaders,
  router: ReturnType<typeof useRouter>,
  activeWorkspaceId: () => string | undefined,
  hasRetryableDeploymentLink: () => boolean,
  isStartupRouteCurrent: () => boolean,
) {
  const paymentLinkGate = () => ({
    workspaceLinkRefused: isPaymentLinkWorkspaceRefused(activeWorkspaceId()),
  })
  const targetSteps = [
    rememberPaymentLinkStep(router),
    ...deploymentLinkSteps(loaders.deploymentUrlLoader),
  ]

  let projectHandledLink: ProjectLinkIdentity | null = null
  const handledProjectLink = () => projectHandledLink

  if (loaders.workspaceUrlLoader) {
    const loader = loaders.workspaceUrlLoader
    targetSteps.push({
      failureMessage: 'Failed to load workspace from URL:',
      run: (isCurrent) =>
        hasRetryableDeploymentLink()
          ? undefined
          : loader.loadWorkspaceFromUrl(isCurrent),
    })
  }
  const laterSteps: UrlActionStep[] = []
  if (loaders.inviteUrlLoader) {
    const loader = loaders.inviteUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load invite from URL:',
      run: (isCurrent) => loadInviteForStartup(loader, router, isCurrent),
    })
  }
  if (loaders.createWorkspaceUrlLoader) {
    const loader = loaders.createWorkspaceUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load create workspace from URL:',
      run: () => loader.loadCreateWorkspaceFromUrl(),
    })
  }
  if (loaders.pricingTableUrlLoader) {
    const loader = loaders.pricingTableUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load pricing table from URL:',
      run: () => loader.loadPricingTableFromUrl(paymentLinkGate()),
    })
  }
  if (loaders.topUpUrlLoader) {
    const loader = loaders.topUpUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load top-up dialog from URL:',
      run: () => loader.loadTopUpFromUrl(paymentLinkGate()),
    })
  }
  if (loaders.settingsUrlLoader) {
    const loader = loaders.settingsUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to load settings panel from URL:',
      run: () => loader.loadSettingsFromUrl(paymentLinkGate()),
    })
  }
  if (loaders.assetsUrlLoader) {
    const loader = loaders.assetsUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to open assets panel from URL:',
      run: () => loader.loadAssetsFromUrl(),
    })
  }
  if (loaders.assetWorkflowUrlLoader) {
    const loader = loaders.assetWorkflowUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to open the workflow of a file from URL:',
      run: () => loader.loadAssetWorkflowFromUrl(),
    })
  }
  if (loaders.localHandoffUrlLoader) {
    const loader = loaders.localHandoffUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to open the workflow handed over from local:',
      run: () => loader.loadLocalHandoffFromUrl(),
    })
  }
  if (loaders.agentPromptUrlLoader) {
    const loader = loaders.agentPromptUrlLoader
    laterSteps.push({
      failureMessage: 'Failed to open the agent with a prompt from URL:',
      run: () => loader.loadAgentPromptFromUrl(),
    })
  }
  laterSteps.push(
    sweepStep(
      loaders.workflowLinkUrlLoader,
      router,
      hasRetryableDeploymentLink,
      isStartupRouteCurrent,
      handledProjectLink,
    ),
  )

  return {
    targetSteps,
    remainingSteps: [
      ...projectWorkflowSteps(
        loaders.projectWorkflowUrlLoader,
        router,
        hasRetryableDeploymentLink,
        (link) => {
          projectHandledLink = link
        },
      ),
      ...workflowLinkSteps(
        loaders.workflowLinkUrlLoader,
        router,
        hasRetryableDeploymentLink,
        handledProjectLink,
      ),
      ...deferredToNewerLink(loaders.workflowLinkUrlLoader, laterSteps),
    ],
  }
}

/**
 * Runs each step in order; one loader's failure never blocks the rest. Stops
 * immediately when a step reports a reload already in flight — no further
 * step's URL cleanup should run on a page that's about to be torn down.
 * Returns whether a reload is in flight, so the caller can skip work that
 * would otherwise run against the workspace the app is switching away from.
 */
async function runUrlActionSteps(
  steps: UrlActionStep[],
  isCurrent?: () => boolean,
): Promise<boolean> {
  for (const step of steps) {
    if (isCurrent?.() === false) return false
    try {
      if (await step.run(isCurrent)) return true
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
  subscriptionDialog: ReturnType<typeof useSubscriptionDialog> | null,
) {
  if (!subscriptionDialog) return

  void (async () => subscriptionDialog.resumePendingPricingFlow())().catch(
    (error) => {
      reportError(error, {
        surface: 'platform',
        errorType: 'billing_pending_checkout_resume_failure',
      })
    },
  )
}

/** Calls a composable only on the cloud distribution; `null` off it. */
function useIfCloud<T>(create: () => T): T | null {
  return isCloud ? create() : null
}

function instantiateCloudLoaders(): UrlActionLoaders {
  return {
    workflowLinkUrlLoader: useIfCloud(useWorkflowLinkUrlLoader),
    deploymentUrlLoader: useIfCloud(useDeploymentUrlLoader),
    workspaceUrlLoader: useIfCloud(useWorkspaceUrlLoader),
    projectWorkflowUrlLoader: useIfCloud(useProjectWorkflowUrlLoader),
    inviteUrlLoader: useIfCloud(useInviteUrlLoader),
    createWorkspaceUrlLoader: useIfCloud(useCreateWorkspaceUrlLoader),
    pricingTableUrlLoader: useIfCloud(usePricingTableUrlLoader),
    topUpUrlLoader: useIfCloud(useTopUpUrlLoader),
    settingsUrlLoader: useIfCloud(useSettingsUrlLoader),
    assetsUrlLoader: useIfCloud(useAssetsUrlLoader),
    assetWorkflowUrlLoader: useIfCloud(useAssetWorkflowUrlLoader),
    localHandoffUrlLoader: useIfCloud(useLocalHandoffUrlLoader),
    agentPromptUrlLoader: useIfCloud(useAgentPromptUrlLoader),
  }
}

/**
 * Aggregates the query-param "deep link" loaders the cloud app checks on mount
 * (`?deployment`, `?workspace`, `?workflowId`, `?invite`, `?create_workspace`, `?pricing`,
 * `?topup`, `?settings`, `?assets`, `?agent_prompt`), then recovers an interrupted checkout. The loaders
 * are instantiated in setup so their `useRoute`/`useRouter` resolve; call
 * `runUrlActionLoaders()` from `onMounted` once the app is ready.
 */
export function useUrlActionLoaders() {
  const router = useRouter()
  const startupRoute = router.currentRoute.value
  const launchHistoryPosition = window.history.state?.position
  const startupActionQuery = isCloud
    ? readStartupActionQuery(startupRoute.query)
    : startupRoute.query

  const loaders = instantiateCloudLoaders()
  const { workflowLinkUrlLoader, deploymentUrlLoader } = loaders
  const subscriptionDialog = useIfCloud(useSubscriptionDialog)
  const workspaceStore = useIfCloud(useTeamWorkspaceStore)

  const hasRetryableDeploymentLink = () =>
    deploymentUrlLoader?.hasRetryableDeploymentLink() ?? false

  const { targetSteps, remainingSteps } = isCloud
    ? buildUrlActionSteps(
        loaders,
        router,
        () => workspaceStore?.activeWorkspace?.id,
        hasRetryableDeploymentLink,
        isLinkedTemplateRouteCurrent,
      )
    : { targetSteps: [], remainingSteps: [] }
  let earlyTargetRun: Promise<boolean> | undefined
  let leftStartupEntry = false

  const hasNewerWorkflowLink = () =>
    workflowLinkUrlLoader?.hasLinkInFlight() ?? false

  function isOnStartupHistoryEntry() {
    return window.history.state?.position === launchHistoryPosition
  }

  function isLinkedTemplateRouteCurrent() {
    const { path, query } = router.currentRoute.value
    return (
      isOnStartupHistoryEntry() &&
      path === startupRoute.path &&
      LINKED_TEMPLATE_PARAMS.every(
        (param) =>
          !(param in query) ||
          JSON.stringify(query[param]) ===
            JSON.stringify(startupRoute.query[param]),
      )
    )
  }

  async function clearLinkedTemplateRetry() {
    deploymentUrlLoader?.cancelDeploymentRetry()
    const { query: currentQuery, hash } = router.currentRoute.value
    if (
      !isLinkedTemplateRouteCurrent() ||
      hasNewerWorkflowLink() ||
      ('workflowId' in currentQuery &&
        JSON.stringify(currentQuery.workflowId) !==
          JSON.stringify(startupRoute.query.workflowId))
    )
      return

    for (const namespace of [
      PRESERVED_QUERY_NAMESPACES.WORKSPACE,
      PRESERVED_QUERY_NAMESPACES.DEPLOYMENT,
      PRESERVED_QUERY_NAMESPACES.WORKFLOWS,
      PRESERVED_QUERY_NAMESPACES.TEMPLATE,
    ])
      clearPreservedQuery(namespace)

    const query = { ...currentQuery }
    for (const param of LINKED_TEMPLATE_PARAMS) delete query[param]
    try {
      await router.replace({ query, hash })
    } catch (error) {
      console.warn('Failed to clear the abandoned template link:', error)
    }
  }

  function isStartupTargetCurrent() {
    return (
      !hasNewerWorkflowLink() &&
      startupRoute.query.workflowId ===
        router.currentRoute.value.query.workflowId &&
      isLinkedTemplateRouteCurrent()
    )
  }

  function trackStartupEntry(onLeave: () => void) {
    return watch(
      router.currentRoute,
      () => {
        if (!isOnStartupHistoryEntry()) onLeave()
      },
      { flush: 'sync' },
    )
  }

  function runEarlyUrlActionTargets(isCurrent = isStartupTargetCurrent) {
    if (earlyTargetRun) return earlyTargetRun
    const stopTracking = trackStartupEntry(() => {
      leftStartupEntry = true
    })
    earlyTargetRun = runUrlActionSteps(
      targetSteps,
      () => !leftStartupEntry && isOnStartupHistoryEntry() && isCurrent(),
    ).finally(stopTracking)
    return earlyTargetRun
  }

  async function runUrlActionLoaders({ skipStartupTargets = false } = {}) {
    const ownsActions = () => {
      const { query } = router.currentRoute.value
      return (
        isLinkedTemplateRouteCurrent() &&
        (skipStartupTargets || !leftStartupEntry) &&
        ['invite', 'pricing', 'stop', 'cycle', 'topup'].every(
          (param) =>
            !(param in query) ||
            JSON.stringify(query[param]) ===
              JSON.stringify(startupActionQuery[param]),
        )
      )
    }
    if (!ownsActions()) return
    if (skipStartupTargets) rememberPaymentLinkWorkspace(startupRoute.query)
    const reloading = !skipStartupTargets && (await runEarlyUrlActionTargets())
    if (reloading || (await runUrlActionSteps(remainingSteps, ownsActions)))
      return true
    if (ownsActions()) schedulePendingCheckoutRecovery(subscriptionDialog)
  }

  return {
    runUrlActionLoaders,
    runEarlyUrlActionTargets,
    hasNewerWorkflowLink,
    hasRetryableDeploymentLink,
    isLinkedTemplateRouteCurrent,
    isOnStartupHistoryEntry,
    clearLinkedTemplateRetry,
  }
}
