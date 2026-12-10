import {
  memoizeBySlot,
  sourceOf,
  widgetInputLinked
} from '@/core/graph/preview/slotSource'
import type { InstanceSlot } from '@/core/graph/preview/slotSource'
import { previewFunctionFor } from '@/core/graph/preview/previewRegistry'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetPreviewStore } from '@/stores/widgetPreviewStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'

function widgetIdOf({ node }: InstanceSlot, name: string) {
  const graphId = node.graph?.rootGraph.id
  return graphId ? widgetId(graphId, node.id, name) : undefined
}

function widgetValue(output: InstanceSlot, name: string): unknown {
  if (widgetInputLinked(output.node, name)) return undefined
  const id = widgetIdOf(output, name)
  return id && useWidgetValueStore().getWidget(id)?.value
}

function widgetPreview(
  output: InstanceSlot,
  name: string
): PreviewValue | undefined {
  const id = widgetIdOf(output, name)
  const url = id && useWidgetPreviewStore().getImageUrl(id)
  return url ? { kind: 'image', urls: [url] } : undefined
}

function rootedExecutionId({
  node,
  hosts
}: InstanceSlot): NodeExecutionId | null {
  const chain = [...hosts, node]
  return chain[0].graph?.isRootGraph
    ? createNodeExecutionId(chain.map((entry) => entry.id))
    : null
}

function derive(output: InstanceSlot): PreviewValue | undefined {
  const { node, hosts } = output
  const executed = useNodeOutputStore().getNodeImageUrls(
    node,
    rootedExecutionId(output) ?? undefined
  )
  if (executed?.length) return { kind: 'image', urls: executed }

  const preview = previewFunctionFor(node.type, output.name)
  return preview?.({
    input(name) {
      const source = sourceOf({ node, hosts, name })
      return source && outputPreview(source)
    },
    widget: (name) => widgetValue(output, name),
    widgetPreview: (name) => widgetPreview(output, name)
  })
}

/** An output slot's preview: its executed result, else what its preview function derives from its inputs. */
export const outputPreview = memoizeBySlot(derive)
