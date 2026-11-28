import type {
  ExecutableLGraphNode,
  ExecutionId,
  LGraph,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import {
  ExecutableNodeDTO,
  LGraphEventMode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON
} from '@comfyorg/graph-model/workflowSchema'

import { zNodePackMetadata } from '@comfyorg/graph-model/workflowSchema'

import { collectAllNodes } from './graphTraversalUtil'
import { compressWidgetInputSlots } from './litegraphUtil'

type ExportedWidgetValueWrapper = {
  __type__?: unknown
  __value__: unknown
}

function isExportedWidgetValueWrapper(
  value: unknown
): value is ExportedWidgetValueWrapper {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    '__value__' in value
  )
}

/**
 * Inverse of the wrapping applied during Export (API). Curve values carry a
 * type marker and may be objects; untyped wrappers are reserved for arrays so
 * ordinary objects containing a `__value__` property pass through unchanged.
 */
export function unwrapExportedWidgetValue(value: unknown): unknown {
  if (
    isExportedWidgetValueWrapper(value) &&
    (value.__type__ === 'CURVE' || Array.isArray(value.__value__))
  ) {
    return value.__value__
  }
  return value
}

type PromptNode = Pick<ComfyApiWorkflow[string], 'class_type' | 'inputs'>
type Prompt = Record<string, PromptNode>
type Link = [string | number, number]

const BRANCH_NODE_TYPE = 'BranchNode'
const LOOP_BOUNDARY_TYPES = new Set(['StartLoop', 'EndLoop'])

function isLink(value: unknown): value is Link {
  return (
    Array.isArray(value) && value.length === 2 && typeof value[1] === 'number'
  )
}

function pickedBranchInput(node: PromptNode): string | undefined {
  if (node.class_type !== BRANCH_NODE_TYPE) return undefined
  const names = unwrapExportedWidgetValue(node.inputs.branch_names)
  if (!Array.isArray(names)) return undefined
  const index = names.indexOf(node.inputs.branch)
  return index < 0 ? undefined : `autogrow.branch${index}`
}

function unpickedBranchInputs(prompt: Prompt): Map<string, string[]> {
  const cut = new Map<string, string[]>()
  for (const [id, node] of Object.entries(prompt)) {
    const picked = pickedBranchInput(node)
    if (!picked) continue
    const names = Object.entries(node.inputs)
      .filter(
        ([name, value]) =>
          name.startsWith('autogrow.') && name !== picked && isLink(value)
      )
      .map(([name]) => name)
    if (names.length) cut.set(id, names)
  }
  return cut
}

function reachedFromOutputs(
  prompt: Prompt,
  outputs: ReadonlySet<string>,
  cut: ReadonlyMap<string, readonly string[]>
): Set<string> {
  const reached = new Set<string>()
  const pending = [...outputs].filter((id) => Object.hasOwn(prompt, id))
  for (const id of pending) {
    if (reached.has(id)) continue
    reached.add(id)
    for (const [name, value] of Object.entries(prompt[id].inputs)) {
      if (!isLink(value) || cut.get(id)?.includes(name)) continue
      const origin = String(value[0])
      if (Object.hasOwn(prompt, origin)) pending.push(origin)
    }
  }
  return reached
}

/** None when the prompt has a loop: core also runs an End Loop's inputs that no output reaches. */
export function findUnpickedBranchNodes(
  prompt: Prompt,
  outputs: ReadonlySet<string>
): Set<string> {
  const nodes = Object.values(prompt)
  if (nodes.some((node) => LOOP_BOUNDARY_TYPES.has(node.class_type))) {
    return new Set()
  }
  const cut = unpickedBranchInputs(prompt)
  if (!cut.size) return new Set()
  const kept = reachedFromOutputs(prompt, outputs, cut)
  return new Set(
    [...reachedFromOutputs(prompt, outputs, new Map())].filter(
      (id) => !kept.has(id)
    )
  )
}

function isInactiveMode(mode: LGraphEventMode): boolean {
  return mode === LGraphEventMode.NEVER || mode === LGraphEventMode.BYPASS
}

function collectExecutableNodes(
  graph: LGraph
): Map<ExecutionId, ExecutableLGraphNode> {
  const nodeDtoMap = new Map<ExecutionId, ExecutableLGraphNode>()
  for (const node of graph.computeExecutionOrder(false)) {
    const dto: ExecutableLGraphNode = new ExecutableNodeDTO(
      node,
      [],
      nodeDtoMap
    )

    nodeDtoMap.set(dto.id, dto)

    if (isInactiveMode(node.mode)) continue

    for (const innerNode of dto.getInnerNodes()) {
      nodeDtoMap.set(innerNode.id, innerNode)
    }
  }
  return nodeDtoMap
}

function wrapArrayValue(value: unknown): unknown {
  return Array.isArray(value) ? { __value__: value } : value
}

function resolvedInputs(node: ExecutableLGraphNode): Record<string, unknown> {
  const inputs: Record<string, unknown> = {}
  for (const [i, input] of node.inputs.entries()) {
    const resolved = node.resolveInput(i)
    if (!resolved) continue
    inputs[input.name] = resolved.widgetInfo
      ? wrapArrayValue(resolved.widgetInfo.value)
      : [resolved.origin_id, resolved.origin_slot]
  }
  return inputs
}

function branchWidgetValues(
  node: ExecutableLGraphNode
): Record<string, unknown> {
  if (node.comfyClass !== BRANCH_NODE_TYPE) return {}
  return Object.fromEntries(
    (node.widgets ?? []).map((widget) => [
      widget.name,
      wrapArrayValue(widget.value)
    ])
  )
}

function isOutputClass(classType: string | undefined): boolean {
  if (!classType) return false
  return !!LiteGraph.registered_node_types[classType]?.nodeData?.output_node
}

export interface BranchPrunedNodes {
  executionIds: Set<string>
  nodes: Set<LGraphNode>
  queuedIds: Set<string>
  pathsByNode: Map<LGraphNode, string[]>
}

function executionPathsByNode(
  nodes: Iterable<ExecutableLGraphNode>
): Map<LGraphNode, string[]> {
  const paths = new Map<LGraphNode, string[]>()
  for (const node of nodes) {
    if (!(node instanceof ExecutableNodeDTO)) continue
    paths.set(node.node, [...(paths.get(node.node) ?? []), node.id])
  }
  return paths
}

function graphNodesOnlyIn(
  nodes: ExecutableLGraphNode[],
  executionIds: ReadonlySet<string>
): Set<LGraphNode> {
  const kept = new Set<LGraphNode>()
  const pruned = new Set<LGraphNode>()
  for (const node of nodes) {
    if (!(node instanceof ExecutableNodeDTO)) continue
    if (executionIds.has(node.id)) pruned.add(node.node)
    else kept.add(node.node)
  }
  return new Set([...pruned].filter((node) => !kept.has(node)))
}

/** Empty when the graph can't be resolved, so callers keep every candidate. */
export function findBranchPrunedNodes(graph: LGraph): BranchPrunedNodes {
  const none = {
    executionIds: new Set<string>(),
    nodes: new Set<LGraphNode>(),
    queuedIds: new Set<string>(),
    pathsByNode: new Map<LGraphNode, string[]>()
  }
  const hasBranch = (node: { comfyClass?: string }) =>
    node.comfyClass === BRANCH_NODE_TYPE
  if (!collectAllNodes(graph, hasBranch).length) return none
  try {
    const allNodes = [...collectExecutableNodes(graph).values()]
    const nodes = allNodes.filter(
      (node) => !node.isVirtualNode && !isInactiveMode(node.mode)
    )
    const prompt = Object.fromEntries(
      nodes.map((node) => [
        node.id,
        {
          class_type: node.comfyClass ?? '',
          inputs: { ...branchWidgetValues(node), ...resolvedInputs(node) }
        }
      ])
    )
    const outputs = new Set(
      nodes
        .filter((node) => isOutputClass(node.comfyClass))
        .map((node) => node.id)
    )
    const executionIds = findUnpickedBranchNodes(prompt, outputs)
    return {
      executionIds,
      nodes: graphNodesOnlyIn(nodes, executionIds),
      queuedIds: new Set(
        nodes.map((node) => node.id).filter((id) => !executionIds.has(id))
      ),
      pathsByNode: executionPathsByNode(allNodes)
    }
  } catch {
    return none
  }
}

/**
 * Converts the current graph workflow for sending to the API.
 * @note Node widgets are updated before serialization to prepare queueing.
 *
 * @param graph The graph to convert.
 * @param options The options for the conversion.
 *  - `sortNodes`: Whether to sort the nodes by execution order.
 * @returns The workflow and node links
 */
export const graphToPrompt = async (
  graph: LGraph,
  options: { sortNodes?: boolean } = {}
): Promise<{ workflow: ComfyWorkflowJSON; output: ComfyApiWorkflow }> => {
  const { sortNodes = false } = options

  for (const node of graph.computeExecutionOrder(false)) {
    const innerNodes = node.getInnerNodes
      ? node.getInnerNodes(new Map())
      : [node]
    for (const innerNode of innerNodes) {
      if (innerNode.isVirtualNode) {
        innerNode.applyToGraph?.()
      }
    }
  }

  const workflow = graph.serialize({ sortNodes })

  // Remove localized_name from the workflow
  for (const node of workflow.nodes) {
    for (const slot of node.inputs ?? []) {
      delete slot.localized_name
    }
    for (const slot of node.outputs ?? []) {
      delete slot.localized_name
    }
  }

  compressWidgetInputSlots(workflow)
  workflow.extra ??= {}
  workflow.extra.frontendVersion = __COMFYUI_FRONTEND_VERSION__

  const nodeDtoMap = collectExecutableNodes(graph)

  const output: ComfyApiWorkflow = {}
  // Process nodes in order of execution
  for (const node of nodeDtoMap.values()) {
    // Don't serialize muted nodes
    if (node.isVirtualNode || isInactiveMode(node.mode)) continue

    const inputs: ComfyApiWorkflow[string]['inputs'] = {}
    const { widgets } = node

    // Store all widget values in the API prompt.
    // Note: widget.options.serialize controls prompt inclusion (checked here).
    // widget.serialize controls workflow persistence (checked by LGraphNode).
    if (widgets) {
      for (const [i, widget] of widgets.entries()) {
        if (!widget.name || widget.options.serialize === false) continue

        const widgetValue = widget.serializeValue
          ? await widget.serializeValue(node, i)
          : widget.value
        // By default, Array values are reserved to represent node connections.
        // We need to wrap the array as an object to avoid the misinterpretation
        // of the array as a node connection.
        // The backend automatically unwraps the object to an array during
        // execution.
        inputs[widget.name] =
          widget.type === 'curve' && widgetValue != null
            ? { __type__: 'CURVE', __value__: widgetValue }
            : Array.isArray(widgetValue)
              ? { __value__: widgetValue }
              : widgetValue
      }
    }

    Object.assign(inputs, resolvedInputs(node))

    const cnrId = zNodePackMetadata.shape.cnr_id.safeParse(
      node.properties.cnr_id
    ).data
    const auxId = zNodePackMetadata.shape.aux_id.safeParse(
      node.properties.aux_id
    ).data
    const packVersion = zNodePackMetadata.shape.ver.safeParse(
      node.properties.ver
    ).data
    output[node.id] = {
      inputs,
      // TODO(huchenlei): Filter out all nodes that cannot be mapped to a
      // comfyClass.
      class_type: node.comfyClass!,
      // Ignored by the backend. Pack identity rides along so a re-imported
      // prompt can offer install/locate for missing types.
      _meta: {
        title: node.title,
        ...(cnrId && { cnr_id: cnrId }),
        ...(auxId && { aux_id: auxId }),
        ...(packVersion && { ver: packVersion })
      }
    }
  }

  removeLinksToMissingNodes(output)

  return { workflow: workflow as ComfyWorkflowJSON, output }
}

function removeLinksToMissingNodes(output: ComfyApiWorkflow): void {
  for (const { inputs } of Object.values(output)) {
    for (const [i, input] of Object.entries(inputs)) {
      if (
        Array.isArray(input) &&
        input.length === 2 &&
        !Object.hasOwn(output, input[0])
      ) {
        delete inputs[i]
      }
    }
  }
}

/** Judges the prompt's own values, not the live graph, which may have changed since it was built. */
export function dropUnpickedBranches(output: ComfyApiWorkflow): void {
  const nodes = Object.entries(output)
  if (!nodes.some(([, node]) => node.class_type === BRANCH_NODE_TYPE)) return
  const outputs = new Set(
    nodes.filter(([, node]) => isOutputClass(node.class_type)).map(([id]) => id)
  )
  for (const id of findUnpickedBranchNodes(output, outputs)) delete output[id]
  removeLinksToMissingNodes(output)
}
