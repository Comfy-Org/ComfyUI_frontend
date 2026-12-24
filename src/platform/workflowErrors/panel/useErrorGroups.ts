import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import {
  compareExecutionId,
  tryNormalizeNodeExecutionId,
} from '@comfyorg/graph-model/nodeIdentification'
import { SubgraphNode } from '@comfyorg/litegraph/litegraph'
import type { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import {
  getExecutionIdByNode,
  getNodeByExecutionId,
} from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { isString } from 'es-toolkit'
import { computed, reactive, ref, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { t } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import { createTermMatcher } from '@/platform/searchRanking/termSearch'
import {
  resolveMissingErrorMessage,
  resolveRunErrorMessage,
} from '@/platform/workflowErrors/errorCatalog/errorMessageResolver'
import type { ResolvedCatalogErrorMessage } from '@/platform/workflowErrors/errorCatalog/types'
import { countMissingMediaReferences } from '@/platform/workflowErrors/missingMedia/missingMediaGrouping'
import { groupCandidatesByMediaType } from '@/platform/workflowErrors/missingMedia/missingMediaScan'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import {
  countMissingModels,
  groupMissingModelCandidates,
} from '@/platform/workflowErrors/missingModel/missingModelGrouping'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { useDeprecatedNodesStore } from '@/platform/workflowErrors/nodeReplacement/deprecatedNodesStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import {
  useBootBuildName,
  useBootDeploymentLabel,
} from '@/platform/workspace/composables/useDeploymentLabels'
import { useComfyRegistryStore } from '@/stores/comfyRegistryStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { createCancelToken } from '@/utils/createCancelToken'
import { isLGraphNode } from '@/utils/litegraphUtil'
import type { MissingResourceAbsorption } from '@/utils/missingResourceAbsorption'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'

import { shouldRenderExecutionItemList } from './executionItemList'
import { someNodeTypeInSelection } from './selectionEmphasis'
import type { ErrorCardData, ErrorGroup, ErrorItem } from './types'
import { useErrorClassification } from './useErrorClassification'

const PROMPT_CARD_ID = '__prompt__'

const AGENT_PROMPT_ERROR_TYPE_LIST = [
  'agent_api_failed',
  'op_rejected',
  'prefix_abort',
  'guard_trip',
  'apply_failed',
] as const

type AgentPromptErrorType = (typeof AGENT_PROMPT_ERROR_TYPE_LIST)[number]

const AGENT_PROMPT_ERROR_TYPES: ReadonlySet<string> = new Set(
  AGENT_PROMPT_ERROR_TYPE_LIST,
)

function isAgentPromptErrorType(
  errorType: string,
): errorType is AgentPromptErrorType {
  return AGENT_PROMPT_ERROR_TYPES.has(errorType)
}

/** Sentinel: distinguishes "fetch in-flight" from "fetch done, pack not found (null)". */
const RESOLVING = '__RESOLVING__'

export interface MissingPackGroup {
  packId: string | null
  nodeTypes: MissingNodeType[]
  isResolving: boolean
}

export interface SwapNodeGroup {
  type: string
  newNodeId: string | undefined
  nodeTypes: MissingNodeType[]
}

interface GroupEntry {
  type: 'execution'
  displayTitle: string
  displayMessage?: string
  priority: number
  cards: Map<string, ErrorCardData>
}

type CataloguedErrorItem = ErrorItem & ResolvedCatalogErrorMessage

function resolveNodeInfo(rootGraph: LGraph | null, nodeId: NodeExecutionId) {
  const graphNode = rootGraph ? getNodeByExecutionId(rootGraph, nodeId) : null

  return {
    title: resolveNodeDisplayName(graphNode, {
      emptyLabel: '',
      untitledLabel: '',
    }),
    graphNodeId: graphNode ? String(graphNode.id) : undefined,
  }
}

function resolveNodeType(
  rootGraph: LGraph | null,
  nodeId: NodeExecutionId,
): string | undefined {
  return rootGraph ? getNodeByExecutionId(rootGraph, nodeId)?.type : undefined
}

function nodeIdsOf(nodeTypes: readonly MissingNodeType[]): string[] {
  return nodeTypes.flatMap((nodeType) =>
    typeof nodeType === 'string' || nodeType.nodeId == null
      ? []
      : [String(nodeType.nodeId)],
  )
}

function groupSwapNodes(
  nodeTypes: readonly MissingNodeType[],
): SwapNodeGroup[] {
  const map = new Map<string, SwapNodeGroup>()

  for (const nodeType of nodeTypes) {
    if (typeof nodeType === 'string' || !nodeType.isReplaceable) continue

    const typeName = nodeType.type
    const existing = map.get(typeName)
    if (existing) {
      existing.nodeTypes.push(nodeType)
    } else {
      map.set(typeName, {
        type: typeName,
        newNodeId: nodeType.replacement?.new_node_id,
        nodeTypes: [nodeType],
      })
    }
  }

  return Array.from(map.values()).sort((a, b) => a.type.localeCompare(b.type))
}

function getOrCreateGroup(
  groupsMap: Map<string, GroupEntry>,
  groupKey: string,
  displayTitle = groupKey,
  priority = 1,
  displayMessage?: string,
): Map<string, ErrorCardData> {
  let entry = groupsMap.get(groupKey)
  if (!entry) {
    entry = {
      type: 'execution',
      displayTitle,
      displayMessage,
      priority,
      cards: new Map(),
    }
    groupsMap.set(groupKey, entry)
  } else if (!entry.displayMessage && displayMessage) {
    entry.displayMessage = displayMessage
  }
  return entry.cards
}

type ErrorCardSource = {
  rootGraph: LGraph | null
  nodeId: NodeExecutionId
  classType: string
  idPrefix: string
}

function createErrorCard({
  rootGraph,
  nodeId,
  classType,
  idPrefix,
}: ErrorCardSource): ErrorCardData {
  const nodeInfo = resolveNodeInfo(rootGraph, nodeId)
  return {
    id: `${idPrefix}-${nodeId}`,
    title: classType,
    nodeId,
    nodeTitle: nodeInfo.title,
    graphNodeId: nodeInfo.graphNodeId,
    errors: [],
  }
}

function compareNodeId(a: ErrorCardData, b: ErrorCardData): number {
  return compareExecutionId(a.nodeId, b.nodeId)
}

function countExecutionCards(cards: ErrorCardData[]): number {
  if (shouldRenderExecutionItemList(cards)) {
    return cards.reduce((count, card) => count + card.errors.length, 0)
  }

  return cards.length
}

function toSortedGroups(groupsMap: Map<string, GroupEntry>): ErrorGroup[] {
  return Array.from(groupsMap.entries())
    .map(([rawGroupKey, groupData]) => {
      const cards = Array.from(groupData.cards.values()).sort(compareNodeId)
      return {
        type: 'execution' as const,
        severity: 'error' as const,
        groupKey: `execution:${rawGroupKey}`,
        catalogId: rawGroupKey,
        displayTitle: groupData.displayTitle,
        displayMessage: groupData.displayMessage,
        count: countExecutionCards(cards),
        cards,
        priority: groupData.priority,
        blockedLastRun: false,
      }
    })
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority
      return a.displayTitle.localeCompare(b.displayTitle)
    })
}

function cardSearchFields(card: ErrorCardData): string[] {
  return [
    card.nodeId ?? '',
    card.nodeTitle ?? '',
    ...card.errors.flatMap((error) =>
      [
        error.message,
        error.details,
        error.displayTitle,
        error.displayMessage,
        error.displayDetails,
      ].filter(isString),
    ),
  ]
}

function searchErrorGroups(groups: ErrorGroup[], query: string) {
  const matches = createTermMatcher(query)
  if (!matches) return groups

  return groups
    .map((group) => {
      if (group.type !== 'execution') return group
      const cards = group.cards.filter((card) =>
        matches(cardSearchFields(card)),
      )
      return {
        ...group,
        cards,
        count: countExecutionCards(cards),
      }
    })
    .filter((group) => group.type !== 'execution' || group.cards.length > 0)
}

const NO_VIEWED_RESOURCES = {
  missingNodesError: null,
  visibleMissingNodesError: null,
  visibleMissingModelCandidates: null,
  visibleMissingMediaCandidates: null,
}

export function useErrorGroups(
  searchQuery: MaybeRefOrGetter<string>,
  selectedItems: MaybeRefOrGetter<readonly Positionable[]> = [],
) {
  const executionErrorStore = useExecutionErrorStore()
  const missingNodesStore = useMissingNodesErrorStore()
  const deprecatedNodesStore = useDeprecatedNodesStore()
  const missingModelStore = useMissingModelStore()
  const missingMediaStore = useMissingMediaStore()
  const { inferPackFromNodeName } = useComfyRegistryStore()
  const collapseState = reactive<Record<string, boolean>>({})

  const errorClassification = useErrorClassification()

  function viewedRootGraph() {
    return executionErrorStore.viewedDiagnostics?.rootGraph ?? null
  }
  const viewedResources = computed(() => {
    const rootGraphId = executionErrorStore.viewedDiagnostics?.rootGraphId
    if (rootGraphId === undefined) return NO_VIEWED_RESOURCES
    return {
      missingNodesError: missingNodesStore.missingNodesErrorFor(rootGraphId),
      visibleMissingNodesError:
        missingNodesStore.visibleMissingNodesErrorFor(rootGraphId),
      visibleMissingModelCandidates:
        missingModelStore.visibleMissingModelCandidatesFor(rootGraphId),
      visibleMissingMediaCandidates:
        missingMediaStore.visibleMissingMediaCandidatesFor(rootGraphId),
    }
  })
  const visibleMissingNodeTypes = computed(
    () => viewedResources.value.visibleMissingNodesError?.nodeTypes ?? [],
  )

  const deploymentLabel = isCloud ? useBootDeploymentLabel() : undefined
  const buildLabel = isCloud ? useBootBuildName() : undefined

  const selectedNodeInfo = computed(() => {
    const rootGraph = viewedRootGraph()
    const items = toValue(selectedItems)
    const nodeIds = new Set<string>()
    const containerExecutionIds = new Set<NodeExecutionId>()

    for (const item of items) {
      if (!isLGraphNode(item)) continue
      nodeIds.add(String(item.id))
      if (rootGraph && item instanceof SubgraphNode) {
        const execId = getExecutionIdByNode(rootGraph, item)
        if (execId) containerExecutionIds.add(execId)
      }
    }

    return {
      nodeIds: nodeIds.size > 0 ? nodeIds : null,
      containerExecutionIds,
    }
  })

  const hasSelection = computed(() => selectedNodeInfo.value.nodeIds !== null)

  const selectedNodeCount = computed(
    () => selectedNodeInfo.value.nodeIds?.size ?? 0,
  )

  const selectedNodeTitle = computed(() => {
    if (selectedNodeCount.value !== 1) return null
    const node = toValue(selectedItems).find(isLGraphNode)
    if (!node) return null
    return (
      resolveNodeDisplayName(node, {
        emptyLabel: '',
        untitledLabel: '',
      }) || null
    )
  })

  const errorNodeCache = computed(() => {
    const map = new Map<string, LGraphNode>()
    const rootGraph = viewedRootGraph()
    const diagnostics = executionErrorStore.viewedDiagnostics
    if (!rootGraph || !diagnostics) return map
    for (const execId of [
      ...diagnostics.allErrorExecutionIds,
      ...Object.keys(diagnostics.nodeWarnings ?? {}),
    ]) {
      const node = getNodeByExecutionId(rootGraph, execId)
      if (node) map.set(execId, node)
    }
    return map
  })

  const missingNodeCache = computed(() => {
    const map = new Map<string, LGraphNode>()
    const rootGraph = viewedRootGraph()
    if (!rootGraph) return map
    const nodeTypes = visibleMissingNodeTypes.value
    for (const nodeType of nodeTypes) {
      if (typeof nodeType === 'string') continue
      if (nodeType.nodeId == null) continue
      const nodeId = String(nodeType.nodeId)
      const node = getNodeByExecutionId(rootGraph, nodeId)
      if (node) map.set(nodeId, node)
    }
    return map
  })

  function isErrorInSelection(executionNodeId: NodeExecutionId): boolean {
    const nodeIds = selectedNodeInfo.value.nodeIds
    if (!nodeIds) return true

    const graphNode = errorNodeCache.value.get(executionNodeId)
    if (graphNode && nodeIds.has(String(graphNode.id))) return true

    for (const containerExecId of selectedNodeInfo.value
      .containerExecutionIds) {
      if (executionNodeId.startsWith(`${containerExecId}:`)) return true
    }

    return false
  }

  function addNodeErrorToGroup(
    groupsMap: Map<string, GroupEntry>,
    nodeId: NodeExecutionId,
    classType: string,
    idPrefix: string,
    error: CataloguedErrorItem,
    filterBySelection = false,
  ) {
    if (filterBySelection && !isErrorInSelection(nodeId)) return
    const cards = getOrCreateGroup(
      groupsMap,
      error.catalogId,
      error.displayTitle ?? classType,
      1,
      error.displayMessage,
    )
    if (!cards.has(nodeId)) {
      cards.set(
        nodeId,
        createErrorCard({
          rootGraph: viewedRootGraph(),
          nodeId,
          classType,
          idPrefix,
        }),
      )
    }
    const card = cards.get(nodeId)
    if (!card) return
    card.errors.push(error)
  }

  function addUnlocatedErrorToGroup(
    groupsMap: Map<string, GroupEntry>,
    cardId: string,
    classType: string,
    error: CataloguedErrorItem,
    rawNodeId?: string,
  ) {
    const cards = getOrCreateGroup(
      groupsMap,
      error.catalogId,
      error.displayTitle ?? classType,
      1,
      error.displayMessage,
    )
    if (!cards.has(cardId)) {
      cards.set(cardId, {
        id: cardId,
        rawNodeId,
        title: classType,
        errors: [],
      })
    }
    cards.get(cardId)?.errors.push(error)
  }

  function processPromptError(
    groupsMap: Map<string, GroupEntry>,
    filterBySelection = false,
  ): boolean {
    const classifiedPromptError = errorClassification.value.promptError
    if (
      (filterBySelection && selectedNodeInfo.value.nodeIds) ||
      !classifiedPromptError
    )
      return false

    const { error, isAbsorbed } = classifiedPromptError
    if (isAbsorbed) return true

    const resolvedDisplay = resolveRunErrorMessage({
      kind: 'prompt',
      error,
      isCloud,
    })
    const groupDisplayTitle = resolvedDisplay.displayTitle ?? error.message
    const cards = getOrCreateGroup(
      groupsMap,
      `prompt:${error.type}`,
      groupDisplayTitle,
      0,
      resolvedDisplay.displayMessage,
    )

    cards.set(PROMPT_CARD_ID, {
      id: PROMPT_CARD_ID,
      title: groupDisplayTitle,
      errors: [
        {
          message: error.message,
          ...(isAgentPromptErrorType(error.type)
            ? { details: error.details }
            : {}),
          ...resolvedDisplay,
        },
      ],
    })
    return false
  }

  function processNodeErrors(
    groupsMap: Map<string, GroupEntry>,
    filterBySelection = false,
  ): Set<MissingResourceAbsorption> {
    const blockedMissingGroups = new Set<MissingResourceAbsorption>()

    for (const classifiedNodeError of errorClassification.value.nodeErrors) {
      const { rawNodeId, nodeId, nodeError } = classifiedNodeError
      if (filterBySelection && !nodeId) continue
      const nodeDisplayName = nodeId
        ? resolveNodeInfo(viewedRootGraph(), nodeId).title ||
          nodeError.class_type
        : nodeError.class_type

      for (const { error, absorption } of classifiedNodeError.errors) {
        if (absorption) {
          blockedMissingGroups.add(absorption)
          continue
        }

        const cataloguedError = {
          message: error.message,
          details: error.details,
          ...resolveRunErrorMessage({
            kind: 'node_validation',
            error,
            nodeDisplayName,
          }),
        }
        if (!nodeId) {
          addUnlocatedErrorToGroup(
            groupsMap,
            `node-${rawNodeId}`,
            nodeError.class_type,
            cataloguedError,
            rawNodeId,
          )
          continue
        }
        addNodeErrorToGroup(
          groupsMap,
          nodeId,
          nodeError.class_type,
          'node',
          cataloguedError,
          filterBySelection,
        )
      }
    }

    return blockedMissingGroups
  }

  function processExecutionError(
    groupsMap: Map<string, GroupEntry>,
    filterBySelection = false,
  ) {
    const classifiedExecutionError = errorClassification.value.executionError
    if (!classifiedExecutionError) return

    const { error, nodeId, rawNodeId } = classifiedExecutionError
    if (filterBySelection && !nodeId) return
    const cataloguedError = {
      message: `${error.exception_type}: ${error.exception_message}`,
      details: error.traceback?.join('\n'),
      isRuntimeError: true,
      exceptionType: error.exception_type,
      jobId: error.prompt_id,
      ...resolveRunErrorMessage({
        kind: 'execution',
        error,
        nodeDisplayName: nodeId
          ? resolveNodeInfo(viewedRootGraph(), nodeId).title || error.node_type
          : error.node_type,
      }),
    }
    if (nodeId) {
      addNodeErrorToGroup(
        groupsMap,
        nodeId,
        error.node_type,
        'exec',
        cataloguedError,
        filterBySelection,
      )
    } else {
      addUnlocatedErrorToGroup(
        groupsMap,
        `exec-${error.node_id}`,
        error.node_type,
        cataloguedError,
        rawNodeId,
      )
    }
  }

  const asyncResolvedIds = ref<Map<string, string | null>>(new Map())

  const pendingTypes = computed(() =>
    (viewedResources.value.missingNodesError?.nodeTypes ?? []).filter(
      (n): n is Exclude<MissingNodeType, string> =>
        typeof n !== 'string' && !n.cnrId,
    ),
  )

  watch(
    pendingTypes,
    async (pending, _, onCleanup) => {
      const toResolve = pending.filter(
        (n) => asyncResolvedIds.value.get(n.type) === undefined,
      )
      if (!toResolve.length) return

      const resolvingTypes = toResolve.map((n) => n.type)
      const { cancel, isCancelled: isCanceled } = createCancelToken()
      onCleanup(() => {
        cancel()
        const next = new Map(asyncResolvedIds.value)
        for (const type of resolvingTypes) {
          if (next.get(type) === RESOLVING) next.delete(type)
        }
        asyncResolvedIds.value = next
      })

      const updated = new Map(asyncResolvedIds.value)
      for (const type of resolvingTypes) updated.set(type, RESOLVING)
      asyncResolvedIds.value = updated

      const results = await Promise.allSettled(
        toResolve.map(async (n) => ({
          type: n.type,
          packId: (await inferPackFromNodeName.call(n.type))?.id ?? null,
        })),
      )
      if (isCanceled()) return

      const final = new Map(asyncResolvedIds.value)
      for (const r of results) {
        if (r.status === 'fulfilled') {
          final.set(r.value.type, r.value.packId)
        } else {
          console.warn('Failed to resolve pack ID:', r.reason)
        }
      }
      for (const type of resolvingTypes) {
        if (final.get(type) === RESOLVING) final.set(type, null)
      }
      asyncResolvedIds.value = final
    },
    { immediate: true },
  )

  watch(
    () => viewedResources.value.missingNodesError,
    (error) => {
      if (!error && asyncResolvedIds.value.size > 0) {
        asyncResolvedIds.value = new Map()
      }
    },
  )

  const missingPackGroups = computed<MissingPackGroup[]>(() => {
    const nodeTypes = visibleMissingNodeTypes.value
    const map = new Map<
      string | null,
      { nodeTypes: MissingNodeType[]; isResolving: boolean }
    >()
    const resolvingKeys = new Set<string | null>()

    for (const nodeType of nodeTypes) {
      if (typeof nodeType !== 'string' && nodeType.isReplaceable) continue

      let packId: string | null

      if (typeof nodeType === 'string') {
        packId = null
      } else if (nodeType.cnrId) {
        packId = nodeType.cnrId
      } else {
        const resolved = asyncResolvedIds.value.get(nodeType.type)
        if (resolved === undefined || resolved === RESOLVING) {
          packId = null
          resolvingKeys.add(null)
        } else {
          packId = resolved
        }
      }

      const existing = map.get(packId)
      if (existing) {
        existing.nodeTypes.push(nodeType)
      } else {
        map.set(packId, { nodeTypes: [nodeType], isResolving: false })
      }
    }

    for (const key of resolvingKeys) {
      const group = map.get(key)
      if (group) group.isResolving = true
    }

    return Array.from(map.entries())
      .sort(([packIdA], [packIdB]) => {
        if (packIdA === null) return 1
        if (packIdB === null) return -1
        return packIdA.localeCompare(packIdB)
      })
      .map(([packId, { nodeTypes, isResolving }]) => ({
        packId,
        nodeTypes: [...nodeTypes].sort((a, b) => {
          const typeA = typeof a === 'string' ? a : a.type
          const typeB = typeof b === 'string' ? b : b.type
          const typeCmp = typeA.localeCompare(typeB)
          if (typeCmp !== 0) return typeCmp
          const idA = typeof a === 'string' ? '' : String(a.nodeId ?? '')
          const idB = typeof b === 'string' ? '' : String(b.nodeId ?? '')
          return idA.localeCompare(idB, undefined, { numeric: true })
        }),
        isResolving,
      }))
  })

  const swapNodeGroups = computed(() =>
    groupSwapNodes(visibleMissingNodeTypes.value),
  )

  const deprecatedNodeGroups = computed(() => {
    const matches = createTermMatcher(toValue(searchQuery)) ?? (() => true)
    return groupSwapNodes(deprecatedNodesStore.nodeTypes).filter((group) =>
      matches([group.type, group.newNodeId ?? '']),
    )
  })

  function buildMissingNodeGroups(
    blockedLastRun: boolean,
    includeGroup: (nodeTypes: MissingNodeType[]) => boolean = () => true,
  ): ErrorGroup[] {
    const error = viewedResources.value.visibleMissingNodesError
    if (!error) return []

    const groups: ErrorGroup[] = []
    const swapCount = swapNodeGroups.value.filter((group) =>
      includeGroup(group.nodeTypes),
    ).length
    const packCount = missingPackGroups.value.filter((group) =>
      includeGroup(group.nodeTypes),
    ).length

    if (swapCount > 0) {
      groups.push({
        type: 'swap_nodes' as const,
        severity: 'missing' as const,
        groupKey: 'swap_nodes',
        count: swapCount,
        priority: 0,
        blockedLastRun,
        ...resolveMissingErrorMessage({
          kind: 'swap_nodes',
          nodeTypes: error.nodeTypes,
          count: swapCount,
          isCloud,
        }),
      })
    }

    if (packCount > 0) {
      groups.push({
        type: 'missing_node' as const,
        severity: 'missing' as const,
        groupKey: 'missing_node',
        count: packCount,
        priority: 1,
        blockedLastRun,
        ...resolveMissingErrorMessage({
          kind: 'missing_node',
          nodeTypes: error.nodeTypes,
          count: packCount,
          isCloud,
          deploymentLabel: deploymentLabel?.value,
          buildLabel: buildLabel?.value,
        }),
      })
    }

    return groups.sort((a, b) => a.priority - b.priority)
  }

  const missingModelGroups = computed<MissingModelGroup[]>(() => {
    return groupMissingModelCandidates(
      viewedResources.value.visibleMissingModelCandidates,
      isCloud,
    )
  })

  function buildNodeWarningGroups(filterBySelection = false): ErrorGroup[] {
    const cards = Object.entries(
      executionErrorStore.viewedDiagnostics?.nodeWarnings ?? {},
    )
      .flatMap(([rawNodeId, messages]) => {
        const nodeId = tryNormalizeNodeExecutionId(rawNodeId)
        if (!nodeId) return []
        if (filterBySelection && !isErrorInSelection(nodeId)) return []
        const rootGraph = viewedRootGraph()
        const classType = resolveNodeType(rootGraph, nodeId) ?? rawNodeId
        const card = createErrorCard({
          rootGraph,
          nodeId,
          classType,
          idPrefix: 'warning',
        })
        return [{ ...card, errors: messages.map((message) => ({ message })) }]
      })
      .sort(compareNodeId)
    if (!cards.length) return []
    return [
      {
        type: 'execution' as const,
        severity: 'warning' as const,
        groupKey: 'execution:node_warning',
        displayTitle: t('rightSidePanel.nodeWarningsTitle', cards.length),
        displayMessage: t('rightSidePanel.warningsFromRun'),
        count: cards.length,
        cards,
        priority: 4,
        blockedLastRun: false,
      },
    ]
  }

  function buildMissingModelGroups(blockedLastRun: boolean): ErrorGroup[] {
    if (!missingModelGroups.value.length) return []
    const count = countMissingModels(missingModelGroups.value)
    return [
      {
        type: 'missing_model' as const,
        severity: 'missing' as const,
        groupKey: 'missing_model',
        count,
        priority: 2,
        blockedLastRun,
        ...resolveMissingErrorMessage({
          kind: 'missing_model',
          groups: missingModelGroups.value,
          count,
          isCloud,
          deploymentLabel: deploymentLabel?.value,
          buildLabel: buildLabel?.value,
        }),
      },
    ]
  }

  const missingMediaGroups = computed<MissingMediaGroup[]>(() => {
    const candidates = viewedResources.value.visibleMissingMediaCandidates
    if (!candidates?.length) return []
    return groupCandidatesByMediaType(candidates)
  })

  function buildMissingMediaGroups(blockedLastRun: boolean): ErrorGroup[] {
    if (!missingMediaGroups.value.length) return []
    const totalRows = countMissingMediaReferences(missingMediaGroups.value)
    return [
      {
        type: 'missing_media' as const,
        severity: 'missing' as const,
        groupKey: 'missing_media',
        count: totalRows,
        priority: 3,
        blockedLastRun,
        ...resolveMissingErrorMessage({
          kind: 'missing_media',
          groups: missingMediaGroups.value,
          count: totalRows,
          isCloud,
        }),
      },
    ]
  }

  function isAssetErrorInSelection(executionNodeId: NodeExecutionId): boolean {
    const nodeIds = selectedNodeInfo.value.nodeIds
    if (!nodeIds) return true

    const cachedNode = missingNodeCache.value.get(executionNodeId)
    if (cachedNode && nodeIds.has(String(cachedNode.id))) return true

    const rootGraph = viewedRootGraph()
    const graphNode = rootGraph
      ? getNodeByExecutionId(rootGraph, executionNodeId)
      : null
    if (graphNode && nodeIds.has(String(graphNode.id))) return true

    for (const containerExecId of selectedNodeInfo.value
      .containerExecutionIds) {
      if (executionNodeId.startsWith(`${containerExecId}:`)) return true
    }

    return false
  }

  function isAssetCandidateInSelection(nodeId: string | number): boolean {
    const executionNodeId = tryNormalizeNodeExecutionId(nodeId)
    return executionNodeId ? isAssetErrorInSelection(executionNodeId) : false
  }

  const missingModelCandidatesForSelection = computed(() => {
    if (!hasSelection.value) return []
    const candidates = viewedResources.value.visibleMissingModelCandidates
    if (!candidates?.length) return []
    return candidates.filter(
      (c) =>
        (c.nodeId != null && isAssetCandidateInSelection(c.nodeId)) ||
        (c.sourceExecutionId != null &&
          isAssetCandidateInSelection(c.sourceExecutionId)) ||
        c.promotedSources?.some((source) =>
          isAssetCandidateInSelection(source.executionId),
        ),
    )
  })

  const missingModelGroupsForSelection = computed(() =>
    groupMissingModelCandidates(
      missingModelCandidatesForSelection.value,
      isCloud,
    ),
  )

  const missingMediaGroupsForSelection = computed(() => {
    if (!hasSelection.value) return []
    const candidates = viewedResources.value.visibleMissingMediaCandidates
    if (!candidates?.length) return []
    const matched = candidates.filter((c) =>
      isAssetCandidateInSelection(c.nodeId),
    )
    if (!matched.length) return []
    return groupCandidatesByMediaType(matched)
  })

  function buildMissingModelGroupsForSelection(
    blockedLastRun: boolean,
  ): ErrorGroup[] {
    if (!missingModelGroupsForSelection.value.length) return []
    const count = countMissingModels(missingModelGroupsForSelection.value)
    return [
      {
        type: 'missing_model' as const,
        severity: 'missing' as const,
        groupKey: 'missing_model',
        count,
        priority: 2,
        blockedLastRun,
        ...resolveMissingErrorMessage({
          kind: 'missing_model',
          groups: missingModelGroupsForSelection.value,
          count,
          isCloud,
          deploymentLabel: deploymentLabel?.value,
          buildLabel: buildLabel?.value,
        }),
      },
    ]
  }

  function buildMissingMediaGroupsForSelection(
    blockedLastRun: boolean,
  ): ErrorGroup[] {
    if (!missingMediaGroupsForSelection.value.length) return []
    const totalRows = countMissingMediaReferences(
      missingMediaGroupsForSelection.value,
    )
    return [
      {
        type: 'missing_media' as const,
        severity: 'missing' as const,
        groupKey: 'missing_media',
        count: totalRows,
        priority: 3,
        blockedLastRun,
        ...resolveMissingErrorMessage({
          kind: 'missing_media',
          groups: missingMediaGroupsForSelection.value,
          count: totalRows,
          isCloud,
        }),
      },
    ]
  }

  const allErrorGroups = computed<ErrorGroup[]>(() => {
    const groupsMap = new Map<string, GroupEntry>()

    const promptErrorAbsorbed = processPromptError(groupsMap)
    const blockedMissingGroups = processNodeErrors(groupsMap)
    processExecutionError(groupsMap)

    return [
      ...toSortedGroups(groupsMap),
      ...buildMissingNodeGroups(promptErrorAbsorbed),
      ...buildMissingModelGroups(blockedMissingGroups.has('missing_model')),
      ...buildMissingMediaGroups(blockedMissingGroups.has('missing_media')),
      ...buildNodeWarningGroups(),
    ]
  })

  const selectionScopedGroups = computed<ErrorGroup[]>(() => {
    if (!hasSelection.value) return []

    const groupsMap = new Map<string, GroupEntry>()
    void processPromptError(groupsMap, true)
    void processNodeErrors(groupsMap, true)
    processExecutionError(groupsMap, true)

    return [
      ...toSortedGroups(groupsMap),
      ...buildMissingNodeGroups(false, (nodeTypes) =>
        someNodeTypeInSelection(nodeTypes, selectionMatchedAssetNodeIds.value),
      ),
      ...buildMissingModelGroupsForSelection(false),
      ...buildMissingMediaGroupsForSelection(false),
      ...buildNodeWarningGroups(true),
    ]
  })

  const assetNodeIdsWithError = computed<string[]>(() => {
    const candidateIds = [
      ...(viewedResources.value.visibleMissingModelCandidates ?? []),
      ...(viewedResources.value.visibleMissingMediaCandidates ?? []),
    ].map((candidate) => candidate.nodeId)
    return [
      ...candidateIds.filter((nodeId) => nodeId != null).map(String),
      ...nodeIdsOf(visibleMissingNodeTypes.value),
    ]
  })

  const selectionMatchedAssetNodeIds = computed<Set<string>>(() => {
    if (!hasSelection.value) return new Set()
    const matched = new Set(
      [
        ...assetNodeIdsWithError.value,
        ...nodeIdsOf(deprecatedNodesStore.nodeTypes),
      ].filter(isAssetCandidateInSelection),
    )
    for (const candidate of missingModelCandidatesForSelection.value) {
      if (candidate.nodeId != null) matched.add(String(candidate.nodeId))
    }
    return matched
  })

  const selectionMatchedGroupKeys = computed<Set<string>>(() => {
    if (!hasSelection.value) return new Set()
    return new Set(selectionScopedGroups.value.map((group) => group.groupKey))
  })

  const selectionMatchedCardIds = computed<Set<string>>(() => {
    if (!hasSelection.value) return new Set()
    return new Set(
      selectionScopedGroups.value
        .flatMap((group) => (group.type === 'execution' ? group.cards : []))
        .map((card) => card.id),
    )
  })

  const selectionErrorCount = computed(() => {
    if (!hasSelection.value) return 0
    return selectionScopedGroups.value.reduce(
      (sum, group) => sum + group.count,
      0,
    )
  })

  const errorNodeCount = computed(() => {
    const executionNodeIds = allErrorGroups.value
      .flatMap((group) => (group.type === 'execution' ? group.cards : []))
      .map((card) => card.nodeId ?? card.rawNodeId)
      .filter((nodeId) => nodeId != null)
    return new Set([...executionNodeIds, ...assetNodeIdsWithError.value]).size
  })

  const filteredGroups = computed<ErrorGroup[]>(() => {
    const query = toValue(searchQuery).trim()
    return searchErrorGroups(allErrorGroups.value, query)
  })

  return {
    allErrorGroups,
    filteredGroups,
    collapseState,
    errorNodeCache,
    missingNodeCache,
    missingPackGroups,
    missingModelGroups,
    missingMediaGroups,
    swapNodeGroups,
    deprecatedNodeGroups,
    hasSelection,
    selectedNodeCount,
    selectedNodeTitle,
    selectionMatchedGroupKeys,
    selectionMatchedCardIds,
    selectionMatchedAssetNodeIds,
    selectionErrorCount,
    errorNodeCount,
  }
}
