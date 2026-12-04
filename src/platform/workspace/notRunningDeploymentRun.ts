import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'

import { isCloud } from '@/platform/distribution/types'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { useUnreadyDeploymentRun } from '@/platform/workspace/composables/useUnreadyDeploymentRun'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useDeploymentStartStore } from '@/platform/workspace/stores/deploymentStartStore'
import { deploymentStatusTone } from '@/platform/workspace/composables/useDeploymentLabels'

type NotRunningStatus = Extract<
  WorkspaceDeployment['status'],
  'stopping' | 'stop_failed' | 'stopped' | 'failed'
>

const NOT_RUNNING_STATUSES: ReadonlySet<string> = new Set<NotRunningStatus>([
  'stopping',
  'stop_failed',
  'stopped',
  'failed'
])

const NOT_RUNNING_MESSAGE = /^deployment (\S+) is not running \(status (\w+)\)/

interface NotRunningRefusal {
  deploymentId: string
  status: NotRunningStatus
  canStart: boolean
}

function isNotRunningStatus(status: string): status is NotRunningStatus {
  return NOT_RUNNING_STATUSES.has(status)
}

function startBringsBack(body: object): boolean {
  if (!('can_start' in body)) return false
  return body.can_start === true
}

export function notRunningRefusal(error: unknown): NotRunningRefusal | null {
  if (!(error instanceof PromptExecutionError) || error.status !== 400)
    return null
  const body: unknown = error.response.error
  if (typeof body !== 'object' || body === null) return null
  if (!('type' in body) || body.type !== 'PLATFORM_REFUSED') return null
  if (!('message' in body) || typeof body.message !== 'string') return null
  const match = NOT_RUNNING_MESSAGE.exec(body.message)
  if (!match || !isNotRunningStatus(match[2])) return null
  return {
    deploymentId: match[1],
    status: match[2],
    canStart: startBringsBack(body)
  }
}

/** A Start taken or asked for since, which a refusal of an older Run must not undo. */
function startedSinceRun(deploymentId: string): boolean {
  if (useDeploymentStartStore().starts.get(deploymentId)?.phase === 'requested')
    return true
  const held = useDeploymentPickStore().heldStatus(deploymentId)
  return held !== null && deploymentStatusTone(held) === 'pending'
}

/** Shows a Run refused because its deployment is not running on Run on's row, with Start, in place of the raw error. */
export function handledNotRunningDeployment(error: unknown): boolean {
  if (!isCloud) return false
  const refusal = notRunningRefusal(error)
  if (!refusal) return false
  const store = useDeploymentPickStore()
  if (refusal.deploymentId !== store.pickedDeploymentId) return false
  if (!useUnreadyDeploymentRun().isSwitcherOnScreen.value) return false
  if (startedSinceRun(refusal.deploymentId)) {
    store.requestSwitcherOpen()
    return true
  }
  store.holdStatus(refusal.deploymentId, {
    status: refusal.status,
    canStart: refusal.canStart
  })
  store.requestSwitcherOpen()
  return true
}
