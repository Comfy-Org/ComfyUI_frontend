import type { PortRef } from '@/core/graph/preview/portRef'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { sourceOf } from '@/core/graph/preview/portRef'
import { previewFunctionFor } from '@/core/graph/preview/previewRegistry'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { widgetId } from '@comfyorg/graph-model/widgetId'

function widgetValue({ instance }: PortRef, name: string): unknown {
  const { node } = instance
  const graphId = node.graph?.rootGraph.id
  if (!graphId) return undefined
  return useWidgetValueStore().getWidget(widgetId(graphId, node.id, name))
    ?.value
}

function derive(
  output: PortRef,
  visiting: ReadonlySet<LGraphNode>
): PreviewValue | undefined {
  const { node } = output.instance
  if (visiting.has(node)) return undefined

  const executed = useNodeOutputStore().getNodeImageUrls(node)
  if (executed?.length) return { kind: 'image', urls: executed }

  const preview = previewFunctionFor(node.type, output.slot)
  if (!preview) return undefined

  const inner = new Set(visiting).add(node)
  return preview({
    input(name) {
      const slot = node.findInputSlot(name)
      if (slot < 0) return undefined
      const source = sourceOf({ instance: output.instance, slot })
      return source && derive(source, inner)
    },
    widget: (name) => widgetValue(output, name)
  })
}

/**
 * The preview of a node output: its executed result when one exists,
 * otherwise what its registered preview function derives from its inputs.
 */
export function portValue(output: PortRef): PreviewValue | undefined {
  return derive(output, new Set())
}
