import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf, toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { LinkTopology } from '@comfyorg/graph-model/linkTopology'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import { holdsWidgetValue } from '@comfyorg/graph-model/widgetValue'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  claimOutputNames,
  followOutputMoves,
  readOutputNames,
} from '@/core/graph/namedOutputs/namedOutputs'
import {
  canTransferReplacementOwnership,
  transferReplacementOwnership,
} from '@/core/graph/nodeShell/nodeShellState'
import { growAutogrowInput } from '@/core/graph/widgets/dynamicWidgets'
import { t } from '@/i18n'
import { graphNodeEvents } from '@/lib/litegraph/src/graphNodeEvents'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import {
  inputLink,
  inputLinkId,
  outputLinks,
} from '@/lib/litegraph/src/node/slotLinks'
import { nodeDefinition } from '@/lib/litegraph/src/nodeConstruction'
import { isNodeBindable } from '@/lib/litegraph/src/utils/type'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { viewedRootGraph } from '@/platform/workflow/management/viewedRootGraph'
import { useDeprecatedNodesStore } from '@/platform/workflowErrors/nodeReplacement/deprecatedNodesStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import type {
  MissingNodeType,
  NodeReplacement,
} from '@/platform/workflowErrors/nodeReplacement/types'
import { useApp } from '@/scripts/appInstance'
import { clearNodeOwnedStoreState } from '@/stores/clearNodeOwnedStoreState'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import type { EndpointPatch, EndpointUpdate } from '@/stores/linkStore'
import { useLinkStore } from '@/stores/linkStore'
import { useWidgetComponents } from '@/stores/widgetComponents'
import {
  collectAllNodes,
  getExecutionIdByNode,
} from '@/utils/graphTraversalUtil'
import { stripUnsafeNodeNameCharacters } from '@/utils/stripUnsafeNodeNameCharacters'

interface WidgetAssignment {
  name: string
  value: TWidgetValue
}

interface ReplacementGroup {
  type: string
  nodeTypes: MissingNodeType[]
}

/** Compares sanitized type strings to match placeholder → missing node type. */
function findMatchingType(
  graph: LGraph,
  node: LGraphNode,
  selectedTypes: MissingNodeType[],
): Extract<MissingNodeType, { type: string }> | undefined {
  const nodeType = node.type
  for (const selected of selectedTypes) {
    if (typeof selected !== 'object' || !selected.isReplaceable) continue
    if (
      selected.replacement?.editorOnly &&
      selected.nodeId !== getExecutionIdByNode(graph, node)
    )
      continue
    if (stripUnsafeNodeNameCharacters(selected.type) === nodeType)
      return selected
  }
  return undefined
}

interface ReplacementTopologyPlan {
  error?: string
  updates: EndpointUpdate[]
  removals: {
    link: LLink
    topology: LinkTopology
    connection: Pick<
      ReturnType<LLink['resolve']>,
      'input' | 'inputNode' | 'output' | 'outputNode'
    >
  }[]
}

function planReplacementTopology(
  oldNode: LGraphNode,
  newNode: LGraphNode,
  replacement: NodeReplacement,
  graph: LGraph,
): ReplacementTopologyPlan {
  const linkStore = useLinkStore()
  const scope = graphScopeOf(graph)
  const oldNodeId = String(oldNode.id)
  const updates = new Map<LinkId, EndpointUpdate>()
  const addUpdate = (link: LLink, patch: EndpointPatch) => {
    const topology = linkStore.getTopology(scope.rootGraphId, link.id)
    if (!topology) return
    const existing = updates.get(link.id)
    updates.set(link.id, {
      topology,
      patch: { ...existing?.patch, ...patch },
    })
  }

  for (const inputMap of replacement.input_mapping ?? []) {
    if (!('old_id' in inputMap)) continue
    const oldSlot = oldNode.inputs.findIndex(
      (input) => input.name === inputMap.old_id,
    )
    const newSlot = newNode.inputs.findIndex(
      (input) => input.name === inputMap.new_id,
    )
    if (oldSlot === -1 || newSlot === -1) continue
    const linkId = inputLinkId(graph, oldNode.id, oldSlot)
    const link = linkId == null ? undefined : graph.links.get(linkId)
    if (link) addUpdate(link, { targetSlot: newSlot })
  }

  for (const outputMap of replacement.output_mapping ?? []) {
    if (!newNode.outputs[outputMap.new_idx]) continue
    for (const link of outputLinks(graph, oldNode.id, outputMap.old_idx)) {
      addUpdate(link, { originSlot: outputMap.new_idx })
    }
  }

  let error: string | undefined
  const removals = [...graph.links.values()].flatMap((link) => {
    if (
      link.origin_id === oldNodeId &&
      replacement.output_mapping == null &&
      !newNode.outputs[link.origin_slot]
    ) {
      error ??= `output slot ${link.origin_slot} cannot preserve link ${link.id}`
    }
    if (
      link.target_id === oldNodeId &&
      replacement.input_mapping == null &&
      !newNode.inputs[link.target_slot]
    ) {
      error ??= `input slot ${link.target_slot} cannot preserve link ${link.id}`
    }
    const update = updates.get(link.id)
    const removesOrigin =
      link.origin_id === oldNodeId &&
      replacement.output_mapping != null &&
      update?.patch.originSlot == null
    const removesTarget =
      link.target_id === oldNodeId &&
      replacement.input_mapping != null &&
      update?.patch.targetSlot == null
    if (!removesOrigin && !removesTarget) return []
    const topology = linkStore.getTopology(scope.rootGraphId, link.id)
    const outputNode = graph.getNodeById(link.origin_id) ?? undefined
    const inputNode = graph.getNodeById(link.target_id) ?? undefined
    return topology
      ? [
          {
            link,
            topology,
            connection: {
              inputNode,
              outputNode,
              input: inputNode?.inputs[link.target_slot],
              output: outputNode?.outputs[link.origin_slot],
            },
          },
        ]
      : []
  })
  return { error, updates: [...updates.values()], removals }
}

function savedWidgetValues(
  serialized: ISerialisedNode,
  replacement: NodeReplacement,
): Record<string, TWidgetValue> {
  if (serialized.widgets_values_named) return serialized.widgets_values_named
  const values = serialized.widgets_values ?? []
  const names =
    replacement.old_widget_ids ??
    soleMappedWidgetName(serialized, replacement, values.length)
  return Object.fromEntries(
    names.flatMap((name, idx) =>
      values[idx] === undefined ? [] : [[name, values[idx]]],
    ),
  )
}

function soleMappedWidgetName(
  serialized: ISerialisedNode,
  replacement: NodeReplacement,
  valueCount: number,
): string[] {
  if (valueCount !== 1) return []
  const socketOnlyInputs = new Set(
    serialized.inputs?.flatMap((input) => (input.widget ? [] : [input.name])),
  )
  const widgetIds = (replacement.input_mapping ?? []).flatMap((inputMap) =>
    'old_id' in inputMap && !socketOnlyInputs.has(inputMap.old_id)
      ? [inputMap.old_id]
      : [],
  )
  return widgetIds.length === 1 ? widgetIds : []
}

function mappingDepth(inputMap: { new_id: string }): number {
  return inputMap.new_id.split('.').length
}

function assignMappedInputs(
  newNode: LGraphNode,
  replacement: NodeReplacement,
  savedValues: Record<string, TWidgetValue>,
): WidgetAssignment[] {
  const assigned: WidgetAssignment[] = []
  function assign(name: string, value: unknown) {
    const widget = newNode.widgets?.find((w) => w.name === name)
    if (!widget || !holdsWidgetValue(widget)) return
    try {
      widget.value = value as TWidgetValue
      assigned.push({ name, value: widget.value })
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'failure_assigning_replacement_widget_value',
        tags: { node_type: replacement.new_node_id, widget_name: name },
      })
    }
  }
  const inputMaps = [...(replacement.input_mapping ?? [])].sort(
    (a, b) => mappingDepth(a) - mappingDepth(b),
  )
  for (const inputMap of inputMaps) {
    if ('set_value' in inputMap) {
      assign(inputMap.new_id, inputMap.set_value)
      continue
    }
    growAutogrowInput(newNode, inputMap.new_id)
    if (Object.hasOwn(savedValues, inputMap.old_id))
      assign(inputMap.new_id, savedValues[inputMap.old_id])
  }
  return assigned
}

/** Auto-generates identity mapping by name for same-structure replacements without backend mapping. */
function generateDefaultMapping(
  serialized: ISerialisedNode,
  newNode: LGraphNode,
): Pick<
  NodeReplacement,
  'input_mapping' | 'output_mapping' | 'old_widget_ids'
> {
  const oldInputNames = new Set(serialized.inputs?.map((i) => i.name) ?? [])

  const inputMapping: { old_id: string; new_id: string }[] = []
  for (const newInput of newNode.inputs) {
    if (oldInputNames.has(newInput.name)) {
      inputMapping.push({ old_id: newInput.name, new_id: newInput.name })
    }
  }

  const oldWidgetIds = (newNode.widgets ?? []).map((w) => w.name)
  for (const widget of newNode.widgets ?? []) {
    if (!oldInputNames.has(widget.name)) {
      inputMapping.push({ old_id: widget.name, new_id: widget.name })
    }
  }

  const outputMapping: { old_idx: number; new_idx: number }[] = []
  for (const [oldIdx, oldOutput] of (serialized.outputs ?? []).entries()) {
    const newIdx = newNode.outputs.findIndex((o) => o.name === oldOutput.name)
    if (newIdx !== -1) {
      outputMapping.push({ old_idx: oldIdx, new_idx: newIdx })
    }
  }

  return {
    input_mapping: inputMapping.length > 0 ? inputMapping : null,
    output_mapping: outputMapping.length > 0 ? outputMapping : null,
    old_widget_ids: oldWidgetIds.length > 0 ? oldWidgetIds : null,
  }
}

interface PreparedNodeReplacement {
  node: LGraphNode
  newNode: LGraphNode
  graph: LGraph
  idx: number
  editorOnly: boolean
  assignedWidgets: WidgetAssignment[]
  outputMapping: NodeReplacement['output_mapping']
  topologyPlan: ReplacementTopologyPlan
}

export function prepareNodeReplacement(
  node: LGraphNode,
  newNode: LGraphNode,
  snapshot?: ISerialisedNode,
): PreparedNodeReplacement | undefined {
  const nodeGraph = node.graph
  if (!nodeGraph) return undefined

  const idx = nodeGraph._nodes.indexOf(node)
  if (idx === -1) return undefined

  newNode.id = node.id
  newNode.order = node.order
  newNode.mode = node.mode
  newNode.flags = { ...node.flags }

  if (
    nodeGraph._nodes[idx] !== node ||
    nodeGraph._nodes_by_id[node.id] !== node ||
    !canTransferReplacementOwnership(node, newNode)
  ) {
    console.error(`Cannot replace node ${node.id}: ownership is invalid`)
    return undefined
  }

  const serialized = snapshot ?? node.last_serialization ?? node.serialize()
  if (serialized.title != null) newNode.title = serialized.title
  if (serialized.properties)
    newNode.properties = { ...newNode.properties, ...serialized.properties }
  newNode.has_errors = false

  return {
    node,
    newNode,
    graph: nodeGraph,
    idx,
    editorOnly: true,
    assignedWidgets: [],
    outputMapping: null,
    topologyPlan: { updates: [], removals: [] },
  }
}

function validateReplacementTopology(
  { node, topologyPlan }: PreparedNodeReplacement,
  linkStore: ReturnType<typeof useLinkStore>,
  scope: ReturnType<typeof graphScopeOf>,
  removalTopologies: LinkTopology[],
): boolean {
  const endpointError = linkStore.validateEndpointUpdates(
    scope,
    topologyPlan.updates,
    removalTopologies,
  )
  if (endpointError) {
    console.error(`Cannot replace node ${node.id}: ${endpointError.message}`)
    return false
  }
  return true
}

function transferPreparedOwnership({
  node,
  newNode,
  graph: nodeGraph,
  idx,
  editorOnly,
}: PreparedNodeReplacement): boolean {
  if (editorOnly) {
    delete newNode.properties.cnr_id
    delete newNode.properties.aux_id
    delete newNode.properties.ver
  }
  if ('Node name for S&R' in newNode.properties)
    newNode.properties['Node name for S&R'] = newNode.type

  if (
    node.graph !== nodeGraph ||
    nodeGraph._nodes[idx] !== node ||
    nodeGraph._nodes_by_id[node.id] !== node ||
    !canTransferReplacementOwnership(node, newNode) ||
    !transferReplacementOwnership(node, newNode)
  ) {
    console.error(
      `Cannot replace node ${node.id}: ownership changed during removal`,
    )
    return false
  }
  return true
}

function notifyDisconnectedLink({
  connection,
  link,
  topology,
}: ReplacementTopologyPlan['removals'][number]): void {
  if (connection.inputNode && connection.input) {
    try {
      connection.inputNode.onConnectionsChange?.(
        NodeSlotType.INPUT,
        topology.targetSlot,
        false,
        link,
        connection.input,
      )
    } catch (error) {
      console.error(`Failed to notify disconnected link ${link.id}`, error)
    }
  }
  if (connection.outputNode && connection.output) {
    try {
      connection.outputNode.onConnectionsChange?.(
        NodeSlotType.OUTPUT,
        topology.originSlot,
        false,
        link,
        connection.output,
      )
    } catch (error) {
      console.error(`Failed to notify disconnected link ${link.id}`, error)
    }
  }
}

function disconnectUnmappedLinks({
  graph: nodeGraph,
  topologyPlan,
}: PreparedNodeReplacement): void {
  for (const removal of topologyPlan.removals) {
    removal.link.disconnect(nodeGraph)
    nodeGraph.incrementVersion()
    notifyDisconnectedLink(removal)
  }
}

function attachReplacementNode(
  {
    node,
    newNode,
    graph: nodeGraph,
    idx,
    outputMapping,
  }: PreparedNodeReplacement,
  scope: ReturnType<typeof graphScopeOf>,
): void {
  try {
    node.onRemoved?.()
  } catch (error) {
    console.error(`Failed to remove replaced node ${node.id}`, error)
  }
  const components = useWidgetComponents()
  components.writeNode(scope.rootGraphId, node.id, newNode.properties)
  clearNodeOwnedStoreState(node)

  nodeGraph._nodes[idx] = newNode
  newNode.graph = nodeGraph
  node.graph = null
  nodeGraph._nodes_by_id[newNode.id] = newNode
  nodeGraph.incrementVersion()
  components.adoptNode(scope.rootGraphId, newNode.id, newNode.properties)
  followOutputMoves(
    nodeGraph,
    newNode,
    readOutputNames(nodeGraph, node),
    newNode.outputs.map((_, slot) =>
      outputMapping
        ? outputMapping.find(({ new_idx }) => new_idx === slot)?.old_idx
        : slot,
    ),
  )
  claimOutputNames(nodeGraph, newNode)
  try {
    newNode.onAdded?.(nodeGraph)
  } catch (error) {
    console.error(`Failed to add replacement node ${newNode.id}`, error)
  }
}

function restoreReplacementWidgetValues(
  newNode: LGraphNode,
  assignedWidgets: WidgetAssignment[],
): void {
  for (const { name, value } of assignedWidgets) {
    const widget = newNode.widgets?.find((w) => w.name === name)
    if (!widget) continue
    try {
      if (widget.value !== value) widget.value = value
      widget.callback?.(value)
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'failure_invoking_replacement_widget_callback',
        tags: { node_type: newNode.type, widget_name: name },
      })
    }
  }
}

function bindReplacementWidgets(newNode: LGraphNode): void {
  for (const widget of newNode.widgets ?? []) {
    if (!isNodeBindable(widget)) continue
    try {
      widget.setNodeId(newNode.id)
    } catch (error) {
      console.error(`Failed to bind replacement widget ${widget.name}`, error)
    }
  }
}

function notifyReplacementInputConnections(
  newNode: LGraphNode,
  nodeGraph: LGraph,
): void {
  const connectedInputs = newNode.inputs.flatMap((input, slot) => {
    const link = inputLink(nodeGraph, newNode.id, slot)
    return link ? [{ input, link }] : []
  })
  for (const { input, link } of connectedInputs) {
    try {
      newNode.onConnectionsChange?.(
        NodeSlotType.INPUT,
        newNode.inputs.indexOf(input),
        true,
        link,
        input,
      )
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'failure_notifying_replacement_input_connection',
        tags: { node_type: newNode.type, input_name: input.name },
      })
    }
  }
}

function notifyReplacementNodeAdded(
  newNode: LGraphNode,
  nodeGraph: LGraph,
): void {
  try {
    nodeGraph.onNodeAdded?.(newNode)
  } catch (error) {
    console.error(`Failed to notify replacement node ${newNode.id}`, error)
  }
  try {
    nodeGraph.events.dispatch('node:added', { node: newNode })
  } catch (error) {
    console.error(`Failed to dispatch replacement node ${newNode.id}`, error)
  }
  graphNodeEvents.dispatch('node:attached', { node: newNode })
}

export function commitNodeReplacement(
  prepared: PreparedNodeReplacement,
): boolean {
  const { node, newNode, graph, editorOnly, assignedWidgets, topologyPlan } =
    prepared
  if (editorOnly && topologyPlan.removals.length) return false
  if (topologyPlan.error) {
    console.error(`Cannot replace node ${node.id}: ${topologyPlan.error}`)
    return false
  }
  const linkStore = useLinkStore()
  const scope = graphScopeOf(graph)
  const removalTopologies = topologyPlan.removals.map(
    ({ topology }) => topology,
  )
  if (
    !validateReplacementTopology(prepared, linkStore, scope, removalTopologies)
  )
    return false
  if (!transferPreparedOwnership(prepared)) return false

  const topologyResult = linkStore.updateEndpoints(
    scope,
    topologyPlan.updates,
    removalTopologies,
  )
  if (!topologyResult.ok) {
    transferReplacementOwnership(newNode, node)
    console.error(
      `Cannot replace node ${node.id}: ${topologyResult.error.message}`,
    )
    return false
  }

  disconnectUnmappedLinks(prepared)
  attachReplacementNode(prepared, scope)
  restoreReplacementWidgetValues(newNode, assignedWidgets)
  bindReplacementWidgets(newNode)
  notifyReplacementInputConnections(newNode, graph)
  notifyReplacementNodeAdded(newNode, graph)
  return true
}

function removeReplacedServerTypes(
  rootGraph: LGraph,
  selected: MissingNodeType[],
  replaced: string[],
): void {
  const types = replaced.filter((type) =>
    selected.some(
      (entry) =>
        typeof entry === 'object' &&
        entry.type === type &&
        entry.replacement &&
        !entry.replacement.editorOnly,
    ),
  )
  if (!types.length) return
  const rootGraphId = toRootGraphId(rootGraph.id)
  const missingNodesStore = useMissingNodesErrorStore()
  const hadMissingNodes =
    missingNodesStore.missingNodesErrorFor(rootGraphId) !== null
  missingNodesStore.removeMissingNodesByType(rootGraphId, types)
  if (hadMissingNodes)
    useExecutionErrorStore().retireResolvedMissingNodePromptError(rootGraphId)
  useDeprecatedNodesStore().removeByType(types)
}

function replacePlaceholder(
  node: LGraphNode,
  replacement: NodeReplacement,
): boolean {
  const graph = node.graph
  if (!graph) return false
  const newNode = LiteGraph.createNode(replacement.new_node_id, undefined, {
    targetGraph: graph,
  })
  if (!newNode) return false
  const serialized = node.last_serialization ?? node.serialize()
  const hasMapping =
    replacement.input_mapping != null || replacement.output_mapping != null
  const effective = hasMapping
    ? replacement
    : { ...replacement, ...generateDefaultMapping(serialized, newNode) }
  const prepared = prepareNodeReplacement(node, newNode, serialized)
  if (!prepared) return false
  prepared.editorOnly = effective.editorOnly === true
  prepared.outputMapping = effective.output_mapping
  prepared.assignedWidgets = assignMappedInputs(
    newNode,
    effective,
    savedWidgetValues(serialized, effective),
  )
  prepared.topologyPlan = planReplacementTopology(
    node,
    newNode,
    effective,
    graph,
  )
  return commitNodeReplacement(prepared)
}

function replaceMissingNode(
  node: LGraphNode,
  match: Extract<MissingNodeType, { type: string }>,
  suggested: NodeReplacement,
): boolean {
  if (!suggested.editorOnly) return replacePlaceholder(node, suggested)
  if (!node.last_serialization || match.nodeId == null) return false

  const replacement = useNodeReplacementStore().getMissingNodeReplacement(
    node.last_serialization,
  )
  const rootGraph = node.graph?.rootGraph
  if (!rootGraph) return false
  if (!replacement?.editorOnly || !replacePlaceholder(node, replacement))
    return false

  const rootGraphId = toRootGraphId(rootGraph.id)
  const missingNodesStore = useMissingNodesErrorStore()
  const hadMissingNodes =
    missingNodesStore.missingNodesErrorFor(rootGraphId) !== null
  missingNodesStore.removeMissingNodesByNodeId(
    rootGraphId,
    String(match.nodeId),
  )
  if (hadMissingNodes)
    useExecutionErrorStore().retireResolvedMissingNodePromptError(rootGraphId)
  return true
}

export function useNodeReplacement() {
  const toast = useToast()

  function replaceInstalledNodes(nodes: readonly LGraphNode[]): void {
    const { canvas, rootGraph } = useApp()
    const graph = canvas.graph
    if (!graph || canvas.state.readOnly) return

    const store = useNodeReplacementStore()
    const changeTracker = useWorkflowStore().activeWorkflow?.changeTracker
    changeTracker?.beforeChange()
    let failed = false
    let replaced = false
    try {
      for (const node of nodes) {
        if (node.graph !== graph) continue
        const replacement = store.getInstalledNodeReplacement(node)
        if (!replacement) continue
        try {
          if (!replacePlaceholder(node, replacement)) {
            failed = true
            continue
          }
          replaced = true
          const newNode = graph.getNodeById(node.id)
          if (newNode && canvas.selectedItems.has(node)) {
            canvas.deselect(node)
            canvas.selectItems([newNode], true)
          }
        } catch (error) {
          failed = true
          reportError(error, {
            surface: 'graph',
            errorType: 'failure_replacing_installed_node',
          })
        }
      }
      if (replaced) {
        rootGraph.updateExecutionOrder()
        graph.setDirtyCanvas(true, true)
      }
    } finally {
      changeTracker?.afterChange()
    }
    if (failed) {
      toast.error(t('g.error'), {
        description: t('nodeReplacement.replaceFailed'),
      })
    }
  }

  function replaceNodesInPlace(selectedTypes: MissingNodeType[]): string[] {
    const replacedTypes: string[] = []
    const failedTypes = new Set<string>()
    let replacementFailed: true | undefined
    let anyNodeReplaced = false
    const graph = viewedRootGraph()
    if (!graph) return replacedTypes
    const recordReplacementFailure = (type: string) => {
      replacementFailed = true
      failedTypes.add(type)
      const replacedTypeIndex = replacedTypes.indexOf(type)
      if (replacedTypeIndex !== -1) {
        replacedTypes.splice(replacedTypeIndex, 1)
      }
    }

    const changeTracker =
      useWorkflowStore().activeWorkflow?.changeTracker ?? null
    changeTracker?.beforeChange()

    const targetTypes = new Set([
      ...selectedTypes.map((t) => (typeof t === 'string' ? t : t.type)),
      ...selectedTypes.map((t) =>
        stripUnsafeNodeNameCharacters(typeof t === 'string' ? t : t.type),
      ),
    ])

    try {
      const placeholders = collectAllNodes(graph, (n) => {
        if (!n.last_serialization && !nodeDefinition(n)?.deprecated)
          return false
        const originalType = n.last_serialization?.type || n.type
        return !!originalType && targetTypes.has(originalType)
      })

      for (const node of new Set(placeholders)) {
        const match = findMatchingType(graph, node, selectedTypes)
        if (!match?.replacement) continue

        if (!replaceMissingNode(node, match, match.replacement)) {
          recordReplacementFailure(match.type)
          continue
        }
        anyNodeReplaced = true
        if (
          !failedTypes.has(match.type) &&
          !replacedTypes.includes(match.type)
        ) {
          replacedTypes.push(match.type)
        }
      }

      if (replacedTypes.length > 0) {
        toast.success(t('g.success'), {
          description: t('nodeReplacement.replacedAllNodes', {
            count: replacedTypes.length,
          }),
          duration: 3000,
        })
      }
      if (replacementFailed) {
        toast.error(t('g.error'), {
          description: t('nodeReplacement.replaceFailed'),
        })
      }
    } catch (error) {
      console.error('Failed to replace nodes:', error)
      toast.error(t('g.error'), {
        description: t('nodeReplacement.replaceFailed'),
      })
    } finally {
      if (anyNodeReplaced) {
        graph.updateExecutionOrder()
        graph.setDirtyCanvas(true, true)
      }
      changeTracker?.afterChange()
    }

    return replacedTypes
  }

  /**
   * Replaces all nodes in a single swap group and removes successfully
   * replaced types from pending warnings and rendered state.
   */
  function replaceGroup(group: ReplacementGroup): void {
    const rootGraph = viewedRootGraph()
    const replaced = replaceNodesInPlace(group.nodeTypes)
    if (rootGraph)
      removeReplacedServerTypes(rootGraph, group.nodeTypes, replaced)
  }

  /**
   * Replaces every available node across all swap groups and removes
   * the succeeded types from pending warnings and rendered state.
   */
  function replaceAllGroups(groups: ReplacementGroup[]): void {
    const allNodeTypes = groups.flatMap((g) => g.nodeTypes)
    const rootGraph = viewedRootGraph()
    const replaced = replaceNodesInPlace(allNodeTypes)
    if (rootGraph) removeReplacedServerTypes(rootGraph, allNodeTypes, replaced)
  }

  return {
    replaceInstalledNodes,
    replaceNodesInPlace,
    replaceGroup,
    replaceAllGroups,
  }
}
