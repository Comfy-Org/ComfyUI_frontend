import {
  createSharedComposable,
  tryOnScopeDispose,
  useThrottleFn
} from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import { storeToRefs } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type {
  ExecutableLGraphNode,
  ExecutionId,
  LGraph
} from '@/lib/litegraph/src/litegraph'
import { ExecutableNodeDTO } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { DeploymentCompatibility } from '@/platform/workspace/api/workspaceApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'

/** Whether a deployment, or Comfy Cloud, can run the open workflow; an unknown mark is rechecked once the answer before it could not answer either, or no re-check is left. */
export type DeploymentCompatibilityMark =
  | { kind: 'runs' }
  | { kind: 'missing'; nodeTypes: string[] }
  | { kind: 'unknown'; rechecked?: true }

function isSkippedByExecution(mode: LGraphEventMode | undefined): boolean {
  return mode === LGraphEventMode.NEVER || mode === LGraphEventMode.BYPASS
}

/** The distinct, sorted node types graphToPrompt would send for a graph. */
export function workflowNodeTypes(graph: LGraph): string[] {
  const types = new Set<string>()
  const executableNodes = new Map<ExecutionId, ExecutableLGraphNode>()

  for (const node of graph.nodes) {
    if (isSkippedByExecution(node.mode)) continue
    const dto = new ExecutableNodeDTO(node, [], executableNodes)
    for (const inner of dto.getInnerNodes()) {
      if (inner.isVirtualNode || isSkippedByExecution(inner.mode)) continue
      const source = inner instanceof ExecutableNodeDTO ? inner.node : null
      types.add(
        source?.last_serialization?.type ?? inner.comfyClass ?? inner.type
      )
    }
  }

  return [...types].sort()
}

export const UNKNOWN_RECHECK_DELAYS_MS: readonly number[] = [
  5_000, 10_000, 20_000
]

function unknownDeploymentIds(
  compatibility: DeploymentCompatibility
): string[] {
  return compatibility.deployments
    .filter((d) => d.unknown)
    .map((d) => d.deployment_id)
}

/** How long a sent check counts as checking when it neither answers nor fails. */
export const CHECKING_BACKSTOP_MS = 20_000

function missingMark(missing: string[]): DeploymentCompatibilityMark {
  return missing.length === 0
    ? { kind: 'runs' }
    : { kind: 'missing', nodeTypes: missing }
}

/**
 * Which of the workspace's deployments, and Comfy Cloud, can run the open
 * workflow. Off, it loads nothing, asks nothing and marks nothing.
 * isChecking holds from each new check until every deployment it could not
 * check has had a re-check, the check fails with no re-check left, or a
 * sent check goes CHECKING_BACKSTOP_MS without an answer.
 */
export const useDeploymentCompatibility = createSharedComposable(() => {
  const { flags } = useFeatureFlags()
  const pickStore = useDeploymentPickStore()
  const { deployments, isVisible } = storeToRefs(pickStore)
  const workspaceStore = useTeamWorkspaceStore()
  const workflowStore = useWorkflowStore()

  const nodeTypes = shallowRef<string[]>([])

  const canAsk = computed(
    () =>
      flags.deploymentCompatibilityMarksEnabled &&
      !!workspaceStore.workspaceId &&
      isVisible.value &&
      deployments.value.length > 0
  )

  function readNodeTypes() {
    const next =
      canAsk.value && useApp().isGraphReady
        ? workflowNodeTypes(useApp().rootGraph)
        : []
    // graphChanged also fires on moves and resizes; keep the same array then
    // so the request key is not rebuilt.
    if (isEqual(next, nodeTypes.value)) return
    nodeTypes.value = next
  }
  const throttledRead = useThrottleFn(readNodeTypes, 200, true, true)
  const onGraphChanged = () => {
    void throttledRead()
  }
  api.addEventListener('graphChanged', onGraphChanged)
  tryOnScopeDispose(() => {
    api.removeEventListener('graphChanged', onGraphChanged)
  })
  watch([() => workflowStore.activeWorkflow, canAsk], readNodeTypes, {
    immediate: true
  })

  watch(
    [
      () => workspaceStore.workspaceId,
      () => flags.deploymentCompatibilityMarksEnabled
    ],
    ([workspaceId, enabled]) => {
      if (enabled && workspaceId && pickStore.state.phase === 'idle') {
        void pickStore.loadOnce()
      }
    },
    { immediate: true }
  )

  const request = computed(() => {
    const workspaceId = workspaceStore.workspaceId
    if (!workspaceId || !canAsk.value || nodeTypes.value.length === 0) {
      return null
    }
    return {
      workspaceId,
      nodeTypes: nodeTypes.value,
      key: JSON.stringify([
        workspaceId,
        deployments.value.map((d) => [d.deployment_id, d.release_id, d.status]),
        nodeTypes.value
      ])
    }
  })
  const requestKey = computed(() => request.value?.key ?? null)

  const answer = shallowRef<{
    key: string
    compatibility: DeploymentCompatibility
    stillUnknown: ReadonlySet<string>
  } | null>(null)
  const settledKey = shallowRef<string | null>(null)
  let checkFailureReported = false
  let latestCheck = 0

  watch(
    requestKey,
    (key, _previousKey, onCleanup) => {
      const check = ++latestCheck
      answer.value = null
      settledKey.value = null
      const current = request.value
      if (key === null || current === null) return
      let recheck: ReturnType<typeof setTimeout> | undefined
      let backstop: ReturnType<typeof setTimeout> | undefined
      const restartBackstop = () => {
        clearTimeout(backstop)
        backstop = setTimeout(() => {
          settledKey.value = key
        }, CHECKING_BACKSTOP_MS)
      }
      onCleanup(() => {
        latestCheck++
        clearTimeout(recheck)
        clearTimeout(backstop)
      })
      let unknownInLastAnswer: ReadonlySet<string> = new Set()
      const countRemainingUnknownsAsRechecked = () => {
        if (answer.value?.key !== key) return
        answer.value = {
          ...answer.value,
          stillUnknown: new Set(
            unknownDeploymentIds(answer.value.compatibility)
          )
        }
      }
      const scheduleRecheck = (attempt: number) => {
        if (attempt >= UNKNOWN_RECHECK_DELAYS_MS.length) return
        recheck = setTimeout(
          () => void ask(attempt + 1),
          UNKNOWN_RECHECK_DELAYS_MS[attempt]
        )
      }
      const ask = async (attempt: number) => {
        restartBackstop()
        try {
          const compatibility = await workspaceApi.checkDeploymentCompatibility(
            current.workspaceId,
            current.nodeTypes
          )
          if (check !== latestCheck) return
          const unknownNow = unknownDeploymentIds(compatibility)
          const rechecksLeft = attempt < UNKNOWN_RECHECK_DELAYS_MS.length
          const stillUnknown = new Set(
            rechecksLeft
              ? unknownNow.filter((id) => unknownInLastAnswer.has(id))
              : unknownNow
          )
          answer.value = { key, compatibility, stillUnknown }
          unknownInLastAnswer = new Set(unknownNow)
          if (unknownNow.every((id) => stillUnknown.has(id))) {
            settledKey.value = key
          } else {
            settledKey.value = null
            clearTimeout(backstop)
          }
          if (unknownNow.length > 0) scheduleRecheck(attempt)
        } catch (error) {
          if (check === latestCheck) {
            if (attempt < UNKNOWN_RECHECK_DELAYS_MS.length) {
              scheduleRecheck(attempt)
              clearTimeout(backstop)
            } else {
              countRemainingUnknownsAsRechecked()
              settledKey.value = key
            }
          }
          if (checkFailureReported) return
          checkFailureReported = true
          reportError(error, {
            surface: 'workspace',
            errorType: 'deployment_compatibility_check_failure',
            level: 'warning'
          })
        }
      }
      void ask(0)
    },
    { immediate: true }
  )

  const currentAnswer = computed(() =>
    answer.value !== null && answer.value.key === requestKey.value
      ? answer.value
      : null
  )
  const compatibility = computed(
    () => currentAnswer.value?.compatibility ?? null
  )

  function markFor(
    deploymentId: string | null
  ): DeploymentCompatibilityMark | null {
    const current = compatibility.value
    if (current === null) return null
    if (deploymentId === null) {
      return missingMark(current.cloud.missing_node_types)
    }
    const entry = current.deployments.find(
      (d) => d.deployment_id === deploymentId
    )
    if (!entry) return null
    if (entry.unknown) {
      return currentAnswer.value?.stillUnknown.has(deploymentId)
        ? { kind: 'unknown', rechecked: true }
        : { kind: 'unknown' }
    }
    return missingMark(entry.missing_node_types)
  }

  const isChecking = computed(
    () => requestKey.value !== null && settledKey.value !== requestKey.value
  )

  const deploymentsThatRunIt = computed<(string | null)[] | null>(() => {
    if (compatibility.value === null) return null
    return [null, ...deployments.value.map((d) => d.deployment_id)].filter(
      (id) => markFor(id)?.kind === 'runs'
    )
  })

  return { compatibility, markFor, isChecking, deploymentsThatRunIt }
})
