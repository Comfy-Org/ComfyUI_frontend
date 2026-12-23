import { resolveDeployEnv } from '@comfyorg/telemetry/rumContext'
import { shallowRef } from 'vue'
import type { RouteLocationNormalized, Router } from 'vue-router'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { getGraphLoadGeneration } from '@/core/graph/graphLoadState'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'

const consumedKey = 'workspaceRunEntryConsumed'
const templateEntryKey = 'workspaceTemplateEntry'
const abandonedTemplatePrefix = 'Comfy.Workspace.AbandonedTemplate.'
const deploymentKey = 'workspaceRunEntryDeployment'
const workspaceKey = 'workspaceRunEntryWorkspace'
const templateKey = 'workspaceRunEntryTemplate'
const productVersionKey = 'workspaceRunEntryProductVersion'
const releaseVersion =
  /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})(?:-(?:alpha|beta|rc|next|stage|contributor)(?:\.(?:0|[1-9]\d{0,5}))?)?$/

export const WORKSPACE_SHELL_VERSION_PARAM = 'workspace_shell_ui_version'

const workspaceLaunchTags = [
  ['utm_source', 'comfy_platform'],
  ['utm_medium', 'product'],
  ['utm_campaign', 'workspace'],
] as const

interface EditorStartup {
  workflowId?: string
  graph: LGraph
  graphGeneration: number
  deploymentConfirmed: boolean
  loadedTemplateId?: string
  activeWorkspaceId?: string | null
  activeDeploymentId?: string | null
}

interface WorkspaceLaunch {
  template: string | null
  workspace: string | null
  deployment: string | null
}

type WorkspaceRunAttribution = {
  workspace_target: 'workspace_web'
  product_version?: string
}

type Entry =
  | { kind: 'initial' | 'closed' }
  | ({
      kind: 'pending'
      workflowId?: string
      productVersion: string | null
    } & WorkspaceLaunch)
  | {
      kind: 'bound'
      workflowId: string
      graph: LGraph
      graphGeneration: number
      attribution: WorkspaceRunAttribution
    }

type EntryHistory = Pick<History, 'state' | 'replaceState'>

function readHistoryState(
  history?: Pick<History, 'state'>,
): Record<string, unknown> {
  const state: unknown = history?.state
  return state && typeof state === 'object' ? { ...state } : {}
}

function writeHistoryState(
  history: EntryHistory,
  fields: Record<string, unknown>,
): void {
  try {
    history.replaceState({ ...readHistoryState(history), ...fields }, '')
  } catch {
    return
  }
}

function isCloudLanding(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    !url.port &&
    url.pathname === '/' &&
    Boolean(resolveDeployEnv(url.hostname))
  )
}

function readWorkspaceLaunch(url: URL): WorkspaceLaunch | null | undefined {
  if (!isCloudLanding(url)) return
  const params = url.searchParams
  const matched = workspaceLaunchTags.every(([key, value]) => {
    const values = params.getAll(key)
    return values.length === 1 && values[0] === value
  })
  if (!matched) return
  if (
    ['template', 'workspace', 'deployment'].some(
      (key) => params.getAll(key).length > 1,
    )
  )
    return null
  return {
    template: params.get('template'),
    workspace: params.get('workspace'),
    deployment: params.get('deployment'),
  }
}

function recordedTarget(state: Record<string, unknown>, key: string) {
  const value = state[key]
  return typeof value === 'string' ? value : null
}

function readProductVersion(value: unknown): string | null {
  if (
    typeof value === 'string' &&
    value === value.trim() &&
    releaseVersion.test(value)
  )
    return value
  return null
}

function resolveWorkspaceLaunch(
  launch: WorkspaceLaunch,
  state: Record<string, unknown>,
  versions: string[],
) {
  const recorded = {
    template: recordedTarget(state, templateKey),
    workspace: recordedTarget(state, workspaceKey),
    deployment: recordedTarget(state, deploymentKey),
  }
  const replacesRecordedLaunch =
    templateKey in state &&
    (['template', 'workspace', 'deployment'] as const).some(
      (key) => launch[key] !== null && launch[key] !== recorded[key],
    )
  const suppliedVersion = versions.length === 1 ? versions[0] : null
  if (replacesRecordedLaunch)
    return { ...launch, productVersion: readProductVersion(suppliedVersion) }
  if (state[consumedKey] === true) return

  return {
    template: launch.template ?? recorded.template,
    workspace: launch.workspace ?? recorded.workspace,
    deployment: launch.deployment ?? recorded.deployment,
    productVersion: readProductVersion(
      versions.length === 0 ? state[productVersionKey] : suppliedVersion,
    ),
  }
}

type LaunchContext = Pick<
  EditorStartup,
  'activeWorkspaceId' | 'activeDeploymentId'
>

function matchesLaunchContext(
  { workspace, deployment }: WorkspaceLaunch,
  { activeWorkspaceId, activeDeploymentId }: LaunchContext,
): boolean {
  const deploymentId = deployment === 'standard' ? null : deployment
  return (
    (workspace === null || activeWorkspaceId === workspace) &&
    (deployment === null || activeDeploymentId === deploymentId)
  )
}

function isCloudOnboardingRoute(
  route: Pick<RouteLocationNormalized, 'matched'>,
) {
  return route.matched.some((record) => record.path === '/cloud')
}

function waitForWorkspaceAuthReturn(
  url: URL,
  router: Router,
  onReturn: (destination: URL | null) => void,
): boolean {
  const initial = router.resolve(url.pathname + url.search + url.hash)
  if (!isCloudOnboardingRoute(initial)) return false
  const previous = getSafePreviousFullPath(initial.query)
  if (!previous) return false
  const destination = new URL(previous, url)
  if (!readWorkspaceLaunch(destination)) return false

  const returnPath = router.resolve(previous).fullPath
  const removeHook = router.afterEach((to, _from, failure) => {
    if (failure || isCloudOnboardingRoute(to)) return
    removeHook()
    onReturn(to.fullPath === returnPath ? destination : null)
  })
  return true
}

export function createWorkspaceRunEntry() {
  const entry = shallowRef<Entry>({ kind: 'initial' })

  function capture(url: URL, history?: EntryHistory): void {
    if (entry.value.kind !== 'initial') return
    const launch = readWorkspaceLaunch(url)
    entry.value = { kind: 'closed' }
    const state = readHistoryState(history)
    if (launch === null && history)
      writeHistoryState(history, { [consumedKey]: true })
    if (!launch) return
    const versions = url.searchParams.getAll(WORKSPACE_SHELL_VERSION_PARAM)
    const targets = resolveWorkspaceLaunch(launch, state, versions)
    if (!targets) return
    if (
      history &&
      (versions.length > 0 ||
        Object.values(launch).some((target) => target !== null))
    )
      writeHistoryState(history, {
        [templateKey]: targets.template,
        [workspaceKey]: targets.workspace,
        [deploymentKey]: targets.deployment,
        [productVersionKey]: targets.productVersion,
        [consumedKey]: false,
      })
    entry.value = {
      kind: 'pending',
      ...targets,
    }
  }

  return {
    get isPending(): boolean {
      return entry.value.kind === 'pending'
    },
    get hasLinkedTemplateNavigation(): boolean {
      const launch = entry.value
      return (
        launch.kind === 'pending' &&
        launch.template !== null &&
        (launch.workspace !== null || launch.deployment !== null)
      )
    },
    get hasTemplateOnlyLaunch(): boolean {
      const launch = entry.value
      return (
        launch.kind === 'pending' &&
        launch.template !== null &&
        launch.workspace === null &&
        launch.deployment === null
      )
    },
    canLoadLinkedTemplate(context: LaunchContext): boolean {
      const launch = entry.value
      return launch.kind === 'pending' && matchesLaunchContext(launch, context)
    },
    capture,
    captureStartup(url: URL, history: EntryHistory, router: Router): void {
      const waitingForAuth = waitForWorkspaceAuthReturn(
        url,
        router,
        (destination) => {
          if (destination) capture(destination, history)
          else entry.value = { kind: 'closed' }
        },
      )
      if (!waitingForAuth) capture(url, history)
    },
    bind(startup: EditorStartup): boolean {
      const launch = entry.value
      if (launch.kind !== 'pending') return false
      entry.value = { kind: 'closed' }
      const { deploymentConfirmed, workflowId, graph, graphGeneration } =
        startup
      if (
        deploymentConfirmed &&
        workflowId &&
        matchesLaunchContext(launch, startup) &&
        (launch.template === null ||
          startup.loadedTemplateId === launch.template)
      ) {
        entry.value = {
          kind: 'bound',
          workflowId,
          graph,
          graphGeneration,
          attribution: {
            workspace_target: 'workspace_web',
            ...(launch.productVersion && {
              product_version: launch.productVersion,
            }),
          },
        }
      }
      return true
    },
    trackStartupWorkflow(workflowId: string | undefined): void {
      const launch = entry.value
      if (launch.kind === 'pending') entry.value = { ...launch, workflowId }
    },
    leaveWorkflow(workflowId: string | undefined): boolean {
      const launch = entry.value
      if (launch.kind !== 'pending' && launch.kind !== 'bound') return false
      if (!launch.workflowId || launch.workflowId === workflowId) return false
      entry.value = { kind: 'closed' }
      return launch.kind === 'pending'
    },
    leaveRoute(): void {
      if (entry.value.kind === 'bound') entry.value = { kind: 'closed' }
    },
    close(): void {
      entry.value = { kind: 'closed' }
    },
    forRun(
      workflowId: string | undefined,
      graph: LGraph,
    ): WorkspaceRunAttribution | undefined {
      if (entry.value.kind !== 'bound') return
      const matches =
        entry.value.workflowId === workflowId &&
        entry.value.graph === graph &&
        entry.value.graphGeneration === getGraphLoadGeneration(graph)
      if (matches) return entry.value.attribution
      entry.value = { kind: 'closed' }
    },
  }
}

const templateLaunchParams = [
  'template',
  'source',
  'mode',
  'workflowId',
  'workspace',
  'deployment',
]

export function trackWorkspaceTemplateEntry(
  history: EntryHistory,
  query: Record<string, unknown>,
) {
  const token = crypto.randomUUID()
  const launch = templateLaunchParams.map((param) =>
    JSON.stringify([query[param]]),
  )
  writeHistoryState(history, { [templateEntryKey]: token })
  return () =>
    safeSessionStorage.setItem(
      abandonedTemplatePrefix + token,
      JSON.stringify(launch),
    )
}

export function isWorkspaceTemplateEntryAbandoned(
  history: EntryHistory,
  query: Record<string, unknown>,
) {
  const token = readHistoryState(history)[templateEntryKey]
  if (typeof token !== 'string') return false
  const saved = safeSessionStorage.getItem(abandonedTemplatePrefix + token)
  if (!saved) return false
  try {
    const launch: unknown = JSON.parse(saved)
    return (
      Array.isArray(launch) &&
      templateLaunchParams.every(
        (param, index) =>
          ((param === 'workspace' || param === 'deployment') &&
            !(param in query)) ||
          launch[index] === JSON.stringify([query[param]]),
      )
    )
  } catch {
    return false
  }
}

export function markWorkspaceRunEntryConsumed(history: History): void {
  writeHistoryState(history, { [consumedKey]: true })
}

export function getWorkspaceRunEntryNavigationState(
  history: Pick<History, 'state'>,
) {
  const state = readHistoryState(history)
  const targets =
    templateKey in state
      ? {
          [templateKey]: recordedTarget(state, templateKey),
          [workspaceKey]: recordedTarget(state, workspaceKey),
          [deploymentKey]: recordedTarget(state, deploymentKey),
          [productVersionKey]: readProductVersion(state[productVersionKey]),
        }
      : {}
  return {
    ...targets,
    [consumedKey]: state[consumedKey] === true,
  }
}

export function installWorkspaceRunEntryHistory(
  router: Router,
  history: Pick<History, 'state'>,
) {
  const routerHistory = router.options.history
  for (const method of ['push', 'replace'] as const) {
    const write = routerHistory[method]
    routerHistory[method] = (to, data) =>
      write(
        to,
        data && consumedKey in data
          ? { ...data, ...getWorkspaceRunEntryNavigationState(history) }
          : data,
      )
  }
}

export const workspaceRunEntry = createWorkspaceRunEntry()
