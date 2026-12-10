import {
  memoizeBySlot,
  sourceOf,
  widgetInputOf
} from '@/core/graph/preview/slotSource'
import type { InstanceSlot } from '@/core/graph/preview/slotSource'
import {
  previewFunctionFor,
  widgetOutputFunction
} from '@/core/graph/preview/previewRegistry'
import { createPromotedHostWidgetIdLookup } from '@/core/graph/subgraph/promotionUtils'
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

function promotedWidgetId({ node, hosts }: InstanceSlot, name: string) {
  const host = hosts.at(-1)
  return host && createPromotedHostWidgetIdLookup(host)(node.id, name)
}

function widgetValue(output: InstanceSlot, name: string): unknown {
  const store = useWidgetValueStore()
  const promoted = promotedWidgetId(output, name)
  const id = widgetIdOf(output, name)
  return (
    (promoted && store.getWidget(promoted)) ||
    (id && store.getWidget(id))
  )?.value
}

function widgetsOf({ node }: InstanceSlot) {
  const graphId = node.graph?.rootGraph.id
  return graphId ? useWidgetValueStore().getNodeWidgets(graphId, node.id) : []
}

function outputPreviewFunction(output: InstanceSlot) {
  const { node, name } = output
  const slot = node.outputs.find((candidate) => candidate.name === name)
  return (
    previewFunctionFor(node.type, name) ??
    (slot &&
      widgetOutputFunction(
        { name, type: String(slot.type) },
        widgetsOf(output),
        node.outputs.length
      ))
  )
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

function executedPreview(output: InstanceSlot): PreviewValue | undefined {
  const urls = useNodeOutputStore().getNodeImageUrls(
    output.node,
    rootedExecutionId(output) ?? undefined
  )
  return urls?.length ? { kind: 'image', urls } : undefined
}

function derive(output: InstanceSlot): PreviewValue | undefined {
  const { node, hosts } = output
  const derived = outputPreviewFunction(output)?.({
    input(name) {
      const source = sourceOf({ node, hosts, name })
      return source && outputPreview(source)
    },
    widget: (name) => inputValue({ node, hosts, name }),
    widgetPreview: (name) => widgetPreview(output, name)
  })
  return derived ?? executedPreview(output)
}

/** An output slot's preview: what its preview function derives from its inputs, else its executed result. */
export const outputPreview = memoizeBySlot(derive)

/** The value an input receives: its source output's value preview, else the input's own widget. */
export function inputValue(input: InstanceSlot): unknown {
  const source = sourceOf(input)
  if (source) {
    const preview = outputPreview(source)
    return preview?.kind === 'value' ? preview.value : undefined
  }
  const widgetInput = widgetInputOf(input)
  return widgetInput && widgetValue(widgetInput, widgetInput.name)
}
