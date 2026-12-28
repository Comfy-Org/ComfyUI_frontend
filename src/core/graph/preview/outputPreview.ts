import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { useWidgetPreviewStore } from '@comfyorg/graph-state/widgetPreviewStore'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'

import { previewFunctionFor } from '@/core/graph/preview/previewRegistry'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'
import {
  memoizeBySlot,
  sourceOf,
  widgetInputLinked,
} from '@/core/graph/preview/slotSource'
import type { InstanceSlot } from '@/core/graph/preview/slotSource'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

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
  name: string,
): PreviewValue | undefined {
  const id = widgetIdOf(output, name)
  const url = id && useWidgetPreviewStore().getImageUrl(id)
  return url ? { kind: 'image', urls: [url] } : undefined
}

function rootedExecutionId({
  node,
  hosts,
}: InstanceSlot): NodeExecutionId | null {
  const chain = [...hosts, node]
  return chain[0].graph?.isRootGraph
    ? createNodeExecutionId(chain.map((entry) => entry.id))
    : null
}

function executedPreview(output: InstanceSlot): PreviewValue | undefined {
  const urls = useNodeOutputStore().getNodeImageUrls(
    output.node,
    rootedExecutionId(output) ?? undefined,
  )
  return urls?.length ? { kind: 'image', urls } : undefined
}

function derive(output: InstanceSlot): PreviewValue | undefined {
  const { node, hosts } = output
  const preview = previewFunctionFor(node.type, output.name)
  const derived = preview?.({
    input(name) {
      const source = sourceOf({ node, hosts, name })
      return source && outputPreview(source)
    },
    widget: (name) => widgetValue(output, name),
    widgetPreview: (name) => widgetPreview(output, name),
  })
  return derived ?? executedPreview(output)
}

/** An output slot's preview: what its preview function derives from its inputs, else its executed result. */
export const outputPreview = memoizeBySlot(derive)
