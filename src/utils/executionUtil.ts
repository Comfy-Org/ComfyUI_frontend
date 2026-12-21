import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import { zNodePackMetadata } from '@comfyorg/graph-model/workflowSchema'

import type {
  ExecutableLGraphNode,
  ExecutionId,
  LGraph,
} from '@/lib/litegraph/src/litegraph'
import {
  ExecutableNodeDTO,
  LGraphEventMode,
} from '@/lib/litegraph/src/litegraph'

import { compressWidgetInputSlots } from './litegraphUtil'

type ExportedWidgetValueWrapper = {
  __type__?: unknown
  __value__: unknown
}

function isExportedWidgetValueWrapper(
  value: unknown,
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

export type VirtualNodeFailure = Pick<ExecutableLGraphNode, 'id' | 'type'>

interface GraphBuilds {
  started: number
  failure?: { error: object; node: VirtualNodeFailure }
}

const graphBuilds = new WeakMap<LGraph, GraphBuilds>()

/**
 * Starts watching one attempt to build `graph`. The returned function names the
 * virtual node that threw `error` only if exactly one build of `graph` ran since.
 */
export function watchVirtualNodeFailure(graph: LGraph) {
  const startedBefore = graphBuilds.get(graph)?.started ?? 0
  return (error: unknown): VirtualNodeFailure | undefined => {
    const builds = graphBuilds.get(graph)
    const failure =
      builds?.started === startedBefore + 1 ? builds.failure : undefined
    return failure && failure.error === error ? failure.node : undefined
  }
}

/**
 * Serializes `graph` for the API. Rejects with the error that a virtual
 * node's `applyToGraph` threw.
 */
export const graphToPrompt = async (
  graph: LGraph,
  options: { sortNodes?: boolean } = {},
): Promise<{ workflow: ComfyWorkflowJSON; output: ComfyApiWorkflow }> => {
  const { sortNodes = false } = options
  const started = (graphBuilds.get(graph)?.started ?? 0) + 1
  graphBuilds.set(graph, { started })

  for (const node of graph.computeExecutionOrder(false)) {
    const innerNodes = node.getInnerNodes
      ? node.getInnerNodes(new Map())
      : [node]
    for (const innerNode of innerNodes) {
      if (!innerNode.isVirtualNode) continue
      try {
        innerNode.applyToGraph?.()
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          graphBuilds.get(graph)?.started === started
        )
          graphBuilds.set(graph, {
            started,
            failure: {
              error,
              node: { id: innerNode.id, type: innerNode.type },
            },
          })
        return Promise.reject(error)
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
      nodeDtoMap,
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
        // Custom-node widgets can arrive without an options object.
        const { options } = widget as Partial<Pick<IBaseWidget, 'options'>>
        if (!widget.name || options?.serialize === false) continue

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
      node.properties.cnr_id,
    ).data
    const auxId = zNodePackMetadata.shape.aux_id.safeParse(
      node.properties.aux_id,
    ).data
    const packVersion = zNodePackMetadata.shape.ver.safeParse(
      node.properties.ver,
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
        ...(packVersion && { ver: packVersion }),
      },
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
