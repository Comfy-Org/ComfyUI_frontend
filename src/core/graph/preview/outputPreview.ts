import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'

import { previewFunctionFor } from '@/core/graph/preview/previewRegistry'
import type {
  PreviewBlock,
  PreviewValue,
} from '@/core/graph/preview/previewRegistry'
import {
  memoizeBySlot,
  sourceOf,
  widgetInputOf,
} from '@/core/graph/preview/slotSource'
import type { InstanceSlot } from '@/core/graph/preview/slotSource'
import { createPromotedHostWidgetIdLookup } from '@/core/graph/subgraph/promotionUtils'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetPreviewStore } from '@/stores/widgetPreviewStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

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
  let upstream: PreviewBlock | undefined
  function sourcePreview(source: InstanceSlot): PreviewValue | undefined {
    const preview = outputPreview(source)
    if (preview?.kind !== 'requiresRun') return preview
    upstream ??= preview
  }
  const derived = previewFunctionFor(
    node.type,
    output.name,
  )?.({
    input(name) {
      const source = sourceOf({ node, hosts, name })
      return source && sourcePreview(source)
    },
    widget(name, unlinkedDefault) {
      const input = { node, hosts, name }
      const source = sourceOf(input)
      if (!source) {
        const widgetInput = widgetInputOf(input)
        return (
          widgetInput &&
          (widgetValue(widgetInput, widgetInput.name) ?? unlinkedDefault)
        )
      }
      const preview = sourcePreview(source)
      return preview?.kind === 'value' ? preview.value : undefined
    },
    widgetPreview: (name) => widgetPreview(output, name),
    linkedInputs: (group) =>
      node.inputs
        .map((input) => input.name)
        .filter(
          (name) =>
            name.startsWith(`${group}.`) && sourceOf({ node, hosts, name }),
        ),
  })
  return derived ?? executedPreview(output) ?? upstream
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
  return unlinkedWidgetValue(input)
}

function unlinkedWidgetValue(input: InstanceSlot): unknown {
  const widgetInput = widgetInputOf(input)
  return widgetInput && widgetValue(widgetInput, widgetInput.name)
}
