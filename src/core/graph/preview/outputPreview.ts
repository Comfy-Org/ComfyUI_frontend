import { memoizeBySlot, sourceOf } from '@/core/graph/preview/slotSource'
import type { InstanceSlot } from '@/core/graph/preview/slotSource'
import { previewFunctionFor } from '@/core/graph/preview/previewRegistry'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'

function widgetValue({ node }: InstanceSlot, name: string): unknown {
  const graphId = node.graph?.rootGraph.id
  if (!graphId) return undefined
  return useWidgetValueStore().getWidget(widgetId(graphId, node.id, name))
    ?.value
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
    widget: (name) => widgetValue(output, name)
  })
}

/** An output slot's preview: its executed result, else what its preview function derives from its inputs. */
export const outputPreview = memoizeBySlot(derive)
