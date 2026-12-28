import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetState } from '@comfyorg/graph-model/widgetState'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import { isBoundsObject } from '@comfyorg/graph-state/layout/geometry'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'
import { computed } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

export interface LinkedUpstreamInfo {
  nodeId: NodeId
  outputName?: string
}

type ValueExtractor<T = unknown> = (
  widgets: WidgetState[],
  outputName: string | undefined,
) => T | undefined

export function useUpstreamValue<T>(
  getLinkedUpstream: () => LinkedUpstreamInfo | undefined,
  extractValue: ValueExtractor<T>,
) {
  const canvasStore = useCanvasStore()
  const widgetValueStore = useWidgetValueStore()

  return computed(() => {
    const upstream = getLinkedUpstream()
    if (!upstream) return undefined
    const graphId = canvasStore.rootGraphId
    if (!graphId) return undefined
    const widgets = widgetValueStore.getNodeWidgets(graphId, upstream.nodeId)
    return extractValue(widgets, upstream.outputName)
  })
}

export function singleValueExtractor<T extends WidgetValue>(
  isValid: (value: unknown) => value is T,
): ValueExtractor<T> {
  return (widgets, outputName) => {
    if (outputName) {
      const matched = widgets.find((w) => w.name === outputName)
      if (matched && isValid(matched.value)) return matched.value
    }
    const validValues = widgets.map((w) => w.value).filter(isValid)
    return validValues.length === 1 ? validValues[0] : undefined
  }
}

export function boundsExtractor(): ValueExtractor<Bounds> {
  const single = singleValueExtractor(isBoundsObject)
  return (widgets, outputName) => {
    const singleResult = single(widgets, outputName)
    if (singleResult) return singleResult

    // Fallback: assemble from individual widgets matching BoundingBoxInputSpec field names
    const getNum = (name: string): number | undefined => {
      const w = widgets.find((w) => w.name === name)
      return typeof w?.value === 'number' ? w.value : undefined
    }
    const x = getNum('x')
    const y = getNum('y')
    const width = getNum('width')
    const height = getNum('height')
    if (
      x !== undefined &&
      y !== undefined &&
      width !== undefined &&
      height !== undefined
    ) {
      return { x, y, width, height }
    }
    return undefined
  }
}
