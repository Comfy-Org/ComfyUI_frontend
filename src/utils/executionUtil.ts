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
import { runEcsPromptTransforms } from '@/platform/extApiEcs/registryAccess'
import { getEcsExtensionRuntime } from '@/platform/extApiEcs/runtime'
import { Toast } from '@/platform/extApiEcs/tokens'
import type {
  NodeId as EcsNodeId,
  WidgetValue as EcsWidgetValue
} from '@/platform/extApiEcs/types'
import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON
} from '@comfyorg/graph-model/workflowSchema'

import { zNodePackMetadata } from '@comfyorg/graph-model/workflowSchema'

import { compressWidgetInputSlots } from './litegraphUtil'

export interface GraphToPromptResult {
  workflow: ComfyWorkflowJSON
  output: ComfyApiWorkflow
  aborted?: boolean
  abortReason?: string
}

type PromptWidgetTransformOutcome =
  | { readonly aborted: false; readonly value: unknown }
  | { readonly aborted: true; readonly reason: string }

function notifyEcsPromptAbort(reason: string): void {
  try {
    getEcsExtensionRuntime().world.resource(Toast).show({
      severity: 'warn',
      summary: 'Prompt aborted',
      detail: reason
    })
  } catch {
    // Headless runtimes without Toast resource still abort cleanly.
  }
}

async function applyEcsPromptWidgetTransforms(
  node: ExecutableLGraphNode,
  sourceNode: LGraphNode | undefined,
  widgetName: string,
  widgetMeta: Readonly<Record<string, unknown>> | undefined,
  rawValue: unknown
): Promise<PromptWidgetTransformOutcome> {
  const result = await runEcsPromptTransforms({
    nodeId: (sourceNode ? String(sourceNode.id) : node.id) as EcsNodeId,
    nodeType: sourceNode?.type ?? node.comfyClass ?? node.type,
    widgetName,
    widgetMeta,
    value: rawValue as EcsWidgetValue
  })
  if (result.aborted) {
    notifyEcsPromptAbort(result.reason)
    return { aborted: true, reason: result.reason }
  }
  return { aborted: false, value: result.output }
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
): Promise<GraphToPromptResult> => {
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
  const sourceNodeMap = new Map<ExecutionId, LGraphNode>()
  for (const node of graph.computeExecutionOrder(false)) {
    const dto: ExecutableLGraphNode = new ExecutableNodeDTO(
      node,
      [],
      nodeDtoMap
    )

    nodeDtoMap.set(dto.id, dto)
    sourceNodeMap.set(dto.id, node)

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

        const rawWidgetValue = widget.serializeValue
          ? await widget.serializeValue(node, i)
          : widget.value
        const transformed = await applyEcsPromptWidgetTransforms(
          node,
          sourceNodeMap.get(node.id),
          widget.name,
          widget.options as unknown as Readonly<Record<string, unknown>>,
          rawWidgetValue
        )
        if (transformed.aborted) {
          return {
            workflow: workflow as ComfyWorkflowJSON,
            output: {},
            aborted: true,
            abortReason: transformed.reason
          }
        }
        const widgetValue = transformed.value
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
