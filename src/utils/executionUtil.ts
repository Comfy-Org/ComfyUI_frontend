import type {
  ExecutableLGraphNode,
  ExecutionId,
  LGraph,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import {
  ExecutableNodeDTO,
  LGraphEventMode
} from '@/lib/litegraph/src/litegraph'
import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON
} from '@comfyorg/graph-model/workflowSchema'

import { zNodePackMetadata } from '@comfyorg/graph-model/workflowSchema'

import { compressWidgetInputSlots } from './litegraphUtil'

class PromptTransformAbortError extends Error {
  constructor(
    readonly transformId: string,
    readonly stage: string,
    reason: string
  ) {
    super(`Prompt aborted by "${transformId}" (${stage}): ${reason}`)
    this.name = 'PromptTransformAbortError'
  }
}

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

/** What a prompt build asks of the node API. */
export interface FrontendExecution {
  /** Puts its own executable form in place of each node whose outputs or inputs a pack resolves. */
  adoptNodes(nodes: Map<ExecutionId, ExecutableLGraphNode>): void
  /** The inputs to leave out of a node's entry in the prompt. */
  omittedInputs(node: ExecutableLGraphNode): readonly string[]
}

/** What a prompt build asks of the node API and of the extension API's prompt stages. */
export interface PromptBuildHooks extends FrontendExecution {
  /** Whether a legacy resolver leaves `node` out of the prompt, and the inputs it writes into its entry. */
  resolveNode(
    graph: LGraph,
    node: LGraphNode
  ): {
    readonly omitFromPrompt: boolean
    readonly overrides: Readonly<Record<string, unknown>>
  }
  /** A widget's value after the prompt transforms, or the transform that stopped the prompt. */
  transformWidgetValue(
    graph: LGraph,
    node: LGraphNode,
    widgetName: string,
    value: unknown
  ): Promise<
    | { readonly ok: true; readonly value: unknown }
    | {
        readonly ok: false
        readonly failedTransformId: string
        readonly stage: string
        readonly cause: unknown
      }
  >
}

/**
 * Converts the current graph workflow for sending to the API.
 * @note Node widgets are updated before serialization to prepare queueing.
 *
 * @param graph The graph to convert.
 * @param options The options for the conversion.
 *  - `sortNodes`: Whether to sort the nodes by execution order.
 *  - `frontendExecution`: The node API's resolvers, suppliers and prompt hooks, and the extension API's prompt stages.
 * @returns The workflow and node links
 */
export const graphToPrompt = async (
  graph: LGraph,
  options: { sortNodes?: boolean; frontendExecution?: PromptBuildHooks } = {}
): Promise<{ workflow: ComfyWorkflowJSON; output: ComfyApiWorkflow }> => {
  const { sortNodes = false, frontendExecution } = options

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
  const dtoSourceNodeMap = new Map<
    ExecutionId,
    { readonly graph: LGraph; readonly node: LGraphNode }
  >()
  for (const node of graph.computeExecutionOrder(false)) {
    const dto: ExecutableLGraphNode = new ExecutableNodeDTO(
      node,
      [],
      nodeDtoMap
    )

    nodeDtoMap.set(dto.id, dto)
    dtoSourceNodeMap.set(dto.id, { graph: node.graph ?? graph, node })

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
  frontendExecution?.adoptNodes(nodeDtoMap)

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

    const source = dtoSourceNodeMap.get(node.id)
    const legacyResolution =
      source && frontendExecution?.resolveNode(source.graph, source.node)
    if (legacyResolution?.omitFromPrompt) {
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

        let widgetValue = widget.serializeValue
          ? await widget.serializeValue(node, i)
          : widget.value

        if (source && frontendExecution) {
          const transformed = await frontendExecution.transformWidgetValue(
            source.graph,
            source.node,
            widget.name,
            widgetValue
          )
          if (!transformed.ok) {
            const reason =
              transformed.cause instanceof Error
                ? transformed.cause.message
                : String(transformed.cause)
            throw new PromptTransformAbortError(
              transformed.failedTransformId,
              transformed.stage,
              reason
            )
          }
          widgetValue = transformed.value
        }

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

    for (const [overrideKey, overrideValue] of Object.entries(
      legacyResolution?.overrides ?? {}
    )) {
      inputs[overrideKey] = overrideValue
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
    for (const name of frontendExecution?.omittedInputs(node) ?? []) {
      delete inputs[name]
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

  // Remove inputs connected to removed nodes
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

  return { workflow: workflow as ComfyWorkflowJSON, output }
}
