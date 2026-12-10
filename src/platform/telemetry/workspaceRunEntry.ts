import { resolveDeployEnv } from '@comfyorg/telemetry/rumContext'

const consumedKey = 'workspaceRunEntryConsumed'
const deploymentKey = 'workspaceRunEntryDeployment'
const workspaceLaunchTags = [
  ['utm_source', 'comfy_platform'],
  ['utm_medium', 'product'],
  ['utm_campaign', 'workspace']
] as const

interface EditorStartup {
  workflowId?: string
  graphGeneration: number
  deploymentConfirmed: boolean
  loadedTemplateId?: string
  activeDeploymentId?: string | null
}

type Entry =
  | { kind: 'initial' | 'closed' | 'abandoned' }
  | { kind: 'pending'; template: string | null; deployment: string | null }
  | { kind: 'bound'; workflowId: string; graphGeneration: number }

type EntryHistory = Pick<History, 'state' | 'replaceState'>

function readHistoryState(history?: EntryHistory): Record<string, unknown> {
  const state: unknown = history?.state
  return state && typeof state === 'object' ? { ...state } : {}
}

function writeHistoryState(
  history: EntryHistory,
  fields: Record<string, unknown>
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

function readWorkspaceLaunch(
  url: URL
): Extract<Entry, { kind: 'pending' }> | undefined {
  if (!isCloudLanding(url)) return
  const params = url.searchParams
  const matched = workspaceLaunchTags.every(([key, value]) => {
    const values = params.getAll(key)
    return values.length === 1 && values[0] === value
  })
  if (!matched) return
  if (
    params.getAll('template').length > 1 ||
    params.getAll('deployment').length > 1
  )
    return
  return {
    kind: 'pending',
    template: params.get('template'),
    deployment: params.get('deployment')
  }
}

export function createWorkspaceRunEntry() {
  let entry: Entry = { kind: 'initial' }

  return {
    capture(url: URL, history?: EntryHistory): void {
      if (entry.kind !== 'initial') return
      entry = { kind: 'closed' }
      const state = readHistoryState(history)
      if (state[consumedKey] === true) return
      const launch = readWorkspaceLaunch(url)
      if (!launch) return
      const previousDeployment = state[deploymentKey]
      if (launch.deployment === null && typeof previousDeployment === 'string')
        launch.deployment = previousDeployment
      // The link loader removes deployment from the URL before it can reload.
      if (
        history &&
        launch.deployment !== null &&
        launch.deployment !== previousDeployment
      )
        writeHistoryState(history, { [deploymentKey]: launch.deployment })
      entry = launch
    },
    bind({
      workflowId,
      graphGeneration,
      deploymentConfirmed,
      loadedTemplateId,
      activeDeploymentId
    }: EditorStartup): boolean {
      if (entry.kind === 'abandoned') {
        entry = { kind: 'closed' }
        return true
      }
      if (entry.kind !== 'pending') return false
      const { template, deployment } = entry
      entry = { kind: 'closed' }
      const expectedDeployment = deployment === 'standard' ? null : deployment
      if (
        deploymentConfirmed &&
        workflowId &&
        (template === null || loadedTemplateId === template) &&
        (deployment === null || activeDeploymentId === expectedDeployment)
      ) {
        entry = { kind: 'bound', workflowId, graphGeneration }
      }
      return true
    },
    leaveWorkflow(workflowId: string | undefined): void {
      if (entry.kind === 'bound' && entry.workflowId !== workflowId)
        entry = { kind: 'closed' }
    },
    leaveRoute(): void {
      if (entry.kind === 'bound') entry = { kind: 'closed' }
    },
    close(): void {
      entry = { kind: 'closed' }
    },
    forRun(
      workflowId: string | undefined,
      graphGeneration: number
    ): 'workspace_web' | undefined {
      if (entry.kind === 'pending') entry = { kind: 'abandoned' }
      if (entry.kind !== 'bound') return
      const matches =
        entry.workflowId === workflowId &&
        entry.graphGeneration === graphGeneration
      if (matches) return 'workspace_web'
      entry = { kind: 'closed' }
    }
  }
}

export function markWorkspaceRunEntryConsumed(history: History): void {
  writeHistoryState(history, { [consumedKey]: true })
}

export const workspaceRunEntry = createWorkspaceRunEntry()
