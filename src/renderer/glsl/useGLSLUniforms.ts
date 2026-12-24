import type { CurveData } from '@comfyorg/graph-model/curve'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { UUID } from '@comfyorg/graph-model/uuid'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import { SUBGRAPH_INPUT_ID } from '@comfyorg/litegraph/constants'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import type { Subgraph } from '@comfyorg/litegraph/subgraph/Subgraph'
import type { SubgraphNode } from '@comfyorg/litegraph/subgraph/SubgraphNode'
import { hexToInt } from '@comfyorg/shared-frontend-utils/colorUtil'
import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { isCurveData } from '@/components/curve/curveUtils'
import { createPromotedHostWidgetIdLookup } from '@/core/graph/subgraph/promotionUtils'
import type { GLSLRendererConfig } from '@/renderer/glsl/useGLSLRenderer'

interface AutogrowGroup {
  max: number
  min: number
  prefix?: string
}

interface UniformSource {
  nodeId: NodeId
  widgetName: string
  hostWidgetId?: WidgetId
  /** Fallback getter for widgets not registered in widgetValueStore (e.g. hidden computed widgets). */
  directValue: () => unknown
}

interface UniformSources {
  floats: UniformSource[]
  ints: UniformSource[]
  bools: UniformSource[]
  curves: UniformSource[]
}

export function getAutogrowLimits(node: LGraphNode): GLSLRendererConfig {
  const defaults: GLSLRendererConfig = {
    maxInputs: 5,
    maxFloatUniforms: 20,
    maxIntUniforms: 20,
    maxBoolUniforms: 10,
    maxCurves: 4,
  }

  if (!('comfyDynamic' in node)) return defaults

  const dynamic: unknown = node.comfyDynamic
  if (
    typeof dynamic !== 'object' ||
    dynamic === null ||
    !('autogrow' in dynamic)
  )
    return defaults

  const groups = dynamic.autogrow as
    | Record<string, AutogrowGroup | undefined>
    | undefined
  if (!groups) return defaults

  const images = groups['images']
  const floats = groups['floats']
  const ints = groups['ints']
  const bools = groups['bools']
  const curves = groups['curves']

  return {
    maxInputs: images?.max ?? defaults.maxInputs,
    maxFloatUniforms: floats?.max ?? defaults.maxFloatUniforms,
    maxIntUniforms: ints?.max ?? defaults.maxIntUniforms,
    maxBoolUniforms: bools?.max ?? defaults.maxBoolUniforms,
    maxCurves: curves?.max ?? defaults.maxCurves,
  }
}

export function extractUniformSources(
  glslNode: LGraphNode,
  subgraph: Subgraph,
  subgraphNode?: SubgraphNode,
): UniformSources {
  const floats: UniformSource[] = []
  const ints: UniformSource[] = []
  const bools: UniformSource[] = []
  const curves: UniformSource[] = []

  const hostWidgetIdForSource = subgraphNode
    ? createPromotedHostWidgetIdLookup(subgraphNode)
    : undefined

  for (const [index, input] of glslNode.inputs.entries()) {
    const link = glslNode.getInputLink(index)
    if (!link || link.origin_id === SUBGRAPH_INPUT_ID) continue

    const sourceNode = subgraph.getNodeById(link.origin_id)
    if (!sourceNode?.widgets?.length) continue

    const inputName = input.name
    const dotIndex = inputName.indexOf('.')
    if (dotIndex === -1) continue

    const prefix = inputName.slice(0, dotIndex)
    if (link.origin_slot >= sourceNode.widgets.length) continue
    const widget = sourceNode.widgets[link.origin_slot]
    const source: UniformSource = {
      nodeId: sourceNode.id,
      widgetName: widget.name,
      hostWidgetId: hostWidgetIdForSource?.(sourceNode.id, widget.name),
      directValue: () => widget.value,
    }

    if (prefix === 'floats') floats.push(source)
    else if (prefix === 'ints') ints.push(source)
    else if (prefix === 'bools') bools.push(source)
    else if (prefix === 'curves') curves.push(source)
  }

  return { floats, ints, bools, curves }
}

export function toNumber(v: unknown): number {
  if (typeof v === 'string' && v.startsWith('#')) return hexToInt(v)
  return Number(v) || 0
}

export function useGLSLUniforms(
  graphId: ComputedRef<UUID | undefined>,
  nodeId: ComputedRef<NodeId | undefined>,
  nodeRef: ComputedRef<LGraphNode | null>,
  uniformSources: ComputedRef<UniformSources | null>,
  rendererConfig: ComputedRef<GLSLRendererConfig>,
) {
  const widgetValueStore = useWidgetValueStore()

  function collectValues<T>(
    subgraphSources: UniformSource[] | undefined,
    groupName: string,
    uniformPrefix: string,
    maxCount: number,
    coerce: (value: unknown) => T,
    defaultValue: T,
  ): T[] {
    const gId = graphId.value
    if (!gId) return []

    if (subgraphSources) {
      return subgraphSources.map(
        ({ nodeId: nId, widgetName, hostWidgetId, directValue }) => {
          const widget = widgetValueStore.getWidget(
            hostWidgetId ?? widgetId(gId, nId, widgetName),
          )
          return coerce(widget?.value ?? directValue() ?? defaultValue)
        },
      )
    }

    const nId = nodeId.value
    const node = nodeRef.value
    if (nId == null || !node) return []

    const values: T[] = []
    for (let i = 0; i < maxCount; i++) {
      const inputName = `${groupName}.${uniformPrefix}${i}`
      const widget = widgetValueStore.getWidget(widgetId(gId, nId, inputName))
      if (widget !== undefined) {
        values.push(coerce(widget.value))
        continue
      }

      const slot = node.inputs.findIndex((inp) => inp.name === inputName)
      if (slot < 0) break

      const link = node.getInputLink(slot)
      if (!link) break
      const upstreamNode = node.getInputNode(slot)
      if (!upstreamNode) break
      const upstreamWidgets = widgetValueStore.getNodeWidgets(
        gId,
        upstreamNode.id,
      )
      if (
        upstreamWidgets.length === 0 ||
        link.origin_slot >= upstreamWidgets.length
      )
        break
      values.push(coerce(upstreamWidgets[link.origin_slot].value))
    }
    return values
  }

  const toBool = (v: unknown): boolean => Boolean(v)

  const floatValues = computed(() =>
    collectValues(
      uniformSources.value?.floats,
      'floats',
      'u_float',
      rendererConfig.value.maxFloatUniforms,
      toNumber,
      0,
    ),
  )

  const intValues = computed(() =>
    collectValues(
      uniformSources.value?.ints,
      'ints',
      'u_int',
      rendererConfig.value.maxIntUniforms,
      toNumber,
      0,
    ),
  )

  const boolValues = computed(() =>
    collectValues(
      uniformSources.value?.bools,
      'bools',
      'u_bool',
      rendererConfig.value.maxBoolUniforms,
      toBool,
      false,
    ),
  )

  const curveValues = computed((): CurveData[] => {
    const gId = graphId.value
    if (!gId) return []

    const sources = uniformSources.value?.curves
    if (sources && sources.length > 0) {
      return sources
        .map(({ nodeId: nId, widgetName, hostWidgetId, directValue }) => {
          const widget = widgetValueStore.getWidget(
            hostWidgetId ?? widgetId(gId, nId, widgetName),
          )
          const value = widget?.value ?? directValue()
          return isCurveData(value) ? value : null
        })
        .filter((v): v is CurveData => v !== null)
    }

    const node = nodeRef.value
    const nId = nodeId.value
    if (nId == null || !node?.inputs) return []

    const values: CurveData[] = []
    const max = rendererConfig.value.maxCurves
    for (let i = 0; i < max; i++) {
      const inputName = `curves.u_curve${i}`

      const widget = widgetValueStore.getWidget(widgetId(gId, nId, inputName))
      if (widget && isCurveData(widget.value)) {
        values.push(widget.value)
        continue
      }

      const slot = node.inputs.findIndex((inp) => inp.name === inputName)
      if (slot < 0) break

      const upstreamNode = node.getInputNode(slot)
      if (!upstreamNode) break

      const upstreamWidgets = widgetValueStore.getNodeWidgets(
        gId,
        upstreamNode.id,
      )
      const curveWidget = upstreamWidgets.find((w) => isCurveData(w.value))
      if (!curveWidget) break
      values.push(curveWidget.value as CurveData)
    }
    return values
  })

  return {
    floatValues,
    intValues,
    boolValues,
    curveValues,
  }
}
