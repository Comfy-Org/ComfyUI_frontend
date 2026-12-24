import type { ExecutionErrorWsMessage } from '@comfyorg/api-client/executionTypes'
import type { NodeError, PromptError } from '@comfyorg/api-client/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type {
  OwningGraphId,
  RootGraphId,
} from '@comfyorg/graph-model/graphScopeId'
import {
  appendNodeExecutionId,
  getAncestorExecutionIds,
} from '@comfyorg/graph-model/nodeIdentification'
import type {
  NodeExecutionId,
  NodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import {
  executionIdFromState,
  executionIdToNodeLocatorId,
  getExecutionIdByNode,
  getNodeByExecutionId,
} from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { computed } from 'vue'

import { liftNodeErrorsToBoundary } from '@/core/graph/subgraph/liftNodeErrorsToBoundary'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { classifyPanelErrors } from '@/utils/errorSeverityClassification'
import { hasErrorForSlot } from '@/utils/executionErrorUtil'

/** The run-error records a projection reads, by root graph. */
export interface RunErrorReads {
  nodeErrorsFor(rootGraphId: RootGraphId): Record<string, NodeError> | null
  executionErrorFor(rootGraphId: RootGraphId): ExecutionErrorWsMessage | null
  promptErrorFor(rootGraphId: RootGraphId): PromptError | null
  nodeWarningsFor(rootGraphId: RootGraphId): Record<string, string[]> | null
}

/** Read-only diagnostics of one live root graph, resolved against its current topology. */
export interface GraphDiagnostics {
  readonly rootGraph: LGraph
  readonly rootGraphId: RootGraphId
  readonly nodeErrors: Record<string, NodeError> | null
  readonly nodeWarnings: Record<string, string[]> | null
  readonly surfacedNodeErrors: Record<string, NodeError> | null
  readonly errorClassification: ReturnType<typeof classifyPanelErrors>
  readonly blockingErrorNodeLocatorIds: ReadonlySet<NodeLocatorId>
  readonly allErrorExecutionIds: readonly string[]
  readonly executionErrorNodeLocatorId: NodeLocatorId | null
  readonly hasMissingError: boolean
  readonly hasNonWarningIssue: boolean
  readonly hasAnyError: boolean
  getNodeErrors(nodeLocatorId: NodeLocatorId): NodeError | undefined
  slotHasError(nodeLocatorId: NodeLocatorId, slotName: string): boolean
  hasMissingModelOnNode(nodeLocatorId: NodeLocatorId): boolean
  hasMissingMediaOnNode(nodeLocatorId: NodeLocatorId): boolean
  isContainerWithInternalError(node: LGraphNode): boolean
  hasNodeWarning(node: LGraphNode): boolean
  isContainerWithMissingResource(node: LGraphNode): boolean
  errorNodeIdsIn(owningGraphId: OwningGraphId): Set<string>
  missingResourceNodeIdsIn(owningGraphId: OwningGraphId): Set<string>
}

function locatorIdsOf(
  rootGraph: LGraph,
  executionIds: Iterable<string>,
): Set<NodeLocatorId> {
  const locators = new Set<NodeLocatorId>()
  for (const executionId of executionIds) {
    const locator = executionIdToNodeLocatorId(rootGraph, executionId)
    if (locator) locators.add(locator)
  }
  return locators
}

function nodeIdsOwnedBy(
  rootGraph: LGraph,
  owningGraphId: OwningGraphId,
  executionIds: Iterable<string>,
): Set<string> {
  const ids = new Set<string>()
  for (const executionId of executionIds) {
    const node = getNodeByExecutionId(rootGraph, executionId)
    if (node?.graph?.id === owningGraphId) ids.add(String(node.id))
  }
  return ids
}

function executionIdInViewedHost(
  rootGraph: LGraph,
  node: LGraphNode,
): NodeExecutionId | null {
  if (node.graph && node.graph !== rootGraph) {
    const { currentHost } = useSubgraphNavigationStore()
    const hostId =
      currentHost?.type === node.graph.id &&
      executionIdFromState(rootGraph, currentHost)
    if (hostId) return appendNodeExecutionId(hostId, node.id)
  }
  return getExecutionIdByNode(rootGraph, node)
}

function containsNode(
  rootGraph: LGraph,
  executionIds: ReadonlySet<string>,
  node: LGraphNode,
): boolean {
  if (!executionIds.size) return false
  const executionId = executionIdInViewedHost(rootGraph, node)
  return executionId !== null && executionIds.has(executionId)
}

export function ancestorsOf(
  executionIds: Iterable<string>,
): Set<NodeExecutionId> {
  const ids = new Set<NodeExecutionId>()
  for (const executionId of executionIds) {
    for (const id of getAncestorExecutionIds(executionId)) ids.add(id)
  }
  return ids
}

/** Projects `runErrors` and the missing-resource stores onto `rootGraph`'s current topology. */
export function createGraphDiagnostics(
  rootGraph: LGraph,
  runErrors: RunErrorReads,
): GraphDiagnostics {
  const { nodeErrorsFor, executionErrorFor, promptErrorFor, nodeWarningsFor } =
    runErrors
  const missingModelStore = useMissingModelStore()
  const missingMediaStore = useMissingMediaStore()
  const missingNodesStore = useMissingNodesErrorStore()
  const rootGraphId = computed(() => toRootGraphId(rootGraph.id))
  const nodeErrors = computed(() => nodeErrorsFor(rootGraphId.value))
  const executionError = computed(() => executionErrorFor(rootGraphId.value))
  const promptError = computed(() => promptErrorFor(rootGraphId.value))
  const nodeWarnings = computed(() => nodeWarningsFor(rootGraphId.value))

  const surfacedNodeErrors = computed(() =>
    nodeErrors.value
      ? liftNodeErrorsToBoundary(rootGraph, nodeErrors.value)
      : null,
  )

  const errorClassification = computed(() =>
    classifyPanelErrors({
      promptError: promptError.value,
      executionError: executionError.value,
      nodeErrors: surfacedNodeErrors.value,
      missingModels: missingModelStore.visibleMissingModelCandidatesFor(
        rootGraphId.value,
      ),
      missingMedia: missingMediaStore.visibleMissingMediaCandidatesFor(
        rootGraphId.value,
      ),
      hasMissingNodes: missingNodesStore.hasMissingNodes(rootGraphId.value),
    }),
  )

  const blockingErrorNodeLocatorIds = computed(() => {
    const classification = errorClassification.value
    const executionIds = classification.nodeErrors
      .filter(({ errors }) => errors.some(({ absorption }) => !absorption))
      .map(({ rawNodeId }) => rawNodeId)
    if (classification.executionError?.rawNodeId != null) {
      executionIds.push(classification.executionError.rawNodeId)
    }
    return locatorIdsOf(rootGraph, ancestorsOf(executionIds))
  })

  const allErrorExecutionIds = computed(() => {
    const ids = Object.keys(surfacedNodeErrors.value ?? {})
    const nodeId = executionError.value?.node_id
    if (nodeId != null) ids.push(String(nodeId))
    return ids
  })

  const executionErrorNodeLocatorId = computed(() => {
    const nodeId = executionError.value?.node_id
    if (nodeId == null) return null
    return executionIdToNodeLocatorId(rootGraph, String(nodeId)) ?? null
  })

  const nodeErrorsByLocatorId = computed(() => {
    const map = new Map<NodeLocatorId, NodeError>()
    for (const [executionId, nodeError] of Object.entries(
      surfacedNodeErrors.value ?? {},
    )) {
      const locatorId = executionIdToNodeLocatorId(rootGraph, executionId)
      if (locatorId) map.set(locatorId, nodeError)
    }
    return map
  })

  const errorAncestorExecutionIds = computed(() =>
    ancestorsOf(allErrorExecutionIds.value),
  )
  const warningAncestorExecutionIds = computed(() =>
    ancestorsOf(Object.keys(nodeWarnings.value ?? {})),
  )

  const missingModelLocatorIds = computed(() =>
    locatorIdsOf(
      rootGraph,
      missingModelStore.missingModelNodeIds(rootGraphId.value),
    ),
  )
  const missingMediaLocatorIds = computed(() =>
    locatorIdsOf(
      rootGraph,
      missingMediaStore.missingMediaNodeIds(rootGraphId.value),
    ),
  )

  const missingResourceAncestorExecutionIds = computed(() =>
    ancestorsOf([
      ...missingModelStore.missingModelNodeIds(rootGraphId.value),
      ...missingMediaStore.missingMediaNodeIds(rootGraphId.value),
      ...missingNodesStore.missingNodeExecutionIds(rootGraphId.value),
    ]),
  )

  const hasMissingError = computed(
    () =>
      missingNodesStore.hasMissingNodes(rootGraphId.value) ||
      missingModelStore.hasMissingModels(rootGraphId.value) ||
      missingMediaStore.hasMissingMedia(rootGraphId.value),
  )

  const hasNonWarningIssue = computed(
    () =>
      !!executionError.value ||
      !!promptError.value ||
      nodeErrors.value !== null ||
      hasMissingError.value,
  )

  function getNodeErrors(locatorId: NodeLocatorId) {
    return nodeErrorsByLocatorId.value.get(locatorId)
  }

  return {
    rootGraph,
    get rootGraphId() {
      return rootGraphId.value
    },
    get nodeErrors() {
      return nodeErrors.value
    },
    get nodeWarnings() {
      return nodeWarnings.value
    },
    get surfacedNodeErrors() {
      return surfacedNodeErrors.value
    },
    get errorClassification() {
      return errorClassification.value
    },
    get blockingErrorNodeLocatorIds() {
      return blockingErrorNodeLocatorIds.value
    },
    get allErrorExecutionIds() {
      return allErrorExecutionIds.value
    },
    get executionErrorNodeLocatorId() {
      return executionErrorNodeLocatorId.value
    },
    get hasMissingError() {
      return hasMissingError.value
    },
    get hasNonWarningIssue() {
      return hasNonWarningIssue.value
    },
    get hasAnyError() {
      return hasNonWarningIssue.value || nodeWarnings.value !== null
    },
    getNodeErrors,
    slotHasError(locatorId, slotName) {
      const nodeError = getNodeErrors(locatorId)
      return !!nodeError && hasErrorForSlot(nodeError.errors, slotName)
    },
    hasMissingModelOnNode(locatorId) {
      return missingModelLocatorIds.value.has(locatorId)
    },
    hasMissingMediaOnNode(locatorId) {
      return missingMediaLocatorIds.value.has(locatorId)
    },
    isContainerWithInternalError(node) {
      return containsNode(rootGraph, errorAncestorExecutionIds.value, node)
    },
    hasNodeWarning(node) {
      return containsNode(rootGraph, warningAncestorExecutionIds.value, node)
    },
    isContainerWithMissingResource(node) {
      return containsNode(
        rootGraph,
        missingResourceAncestorExecutionIds.value,
        node,
      )
    },
    errorNodeIdsIn(owningGraphId) {
      return nodeIdsOwnedBy(
        rootGraph,
        owningGraphId,
        allErrorExecutionIds.value,
      )
    },
    missingResourceNodeIdsIn(owningGraphId) {
      return nodeIdsOwnedBy(
        rootGraph,
        owningGraphId,
        missingResourceAncestorExecutionIds.value,
      )
    },
  }
}
