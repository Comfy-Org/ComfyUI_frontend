import type {
  ExecutableLGraphNode,
  ExecutionId,
  LGraph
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

function isOutputClass(classType: string | undefined): boolean {
  if (!classType) return false
  return !!LiteGraph.registered_node_types[classType]?.nodeData?.output_node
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

  const nodeDtoMap = new Map<ExecutionId, ExecutableLGraphNode>()
  for (const node of graph.computeExecutionOrder(false)) {
    const dto: ExecutableLGraphNode = new ExecutableNodeDTO(
      node,
      [],
      nodeDtoMap
    )

    nodeDtoMap.set(dto.id, dto)

    if (
      node.mode === LGraphEventMode.NEVER ||
      node.mode === LGraphEventMode.BYPASS
    ) {
      continue
    }

    for (const innerNode of dto.getInnerNodes()) {
      nodeDtoMap.set(innerNode.id, innerNode)
    }
  }

  const output: ComfyApiWorkflow = {}
  // Process nodes in order of execution
  for (const node of nodeDtoMap.values()) {
    // Don't serialize muted nodes
    if (
      node.isVirtualNode ||
      node.mode === LGraphEventMode.NEVER ||
      node.mode === LGraphEventMode.BYPASS
    ) {
      continue
    }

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

    // Store all node links
    for (const [i, input] of node.inputs.entries()) {
      const resolvedInput = node.resolveInput(i)
      if (!resolvedInput) continue

      // Resolved to an actual widget value rather than a node connection
      if (resolvedInput.widgetInfo) {
        const { value } = resolvedInput.widgetInfo
        inputs[input.name] = Array.isArray(value) ? { __value__: value } : value
        continue
      }

      inputs[input.name] = [resolvedInput.origin_id, resolvedInput.origin_slot]
    }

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
