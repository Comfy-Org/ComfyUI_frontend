import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { useWidgetValueStore } from '@/stores/widgetValueStore'

import { resolveSubgraphInputTarget } from './resolveSubgraphInputTarget'

export interface PromotedSource {
  nodeId: NodeId
  widgetName: string
}

export function promotedInputSource(
  node: LGraphNode,
  input: INodeInputSlot,
): PromotedSource | undefined {
  if (!input.widgetId) return undefined
  return resolveSubgraphInputTarget(node, input.name)
}

export function inputForWidget(
  node: LGraphNode,
  widget: IBaseWidget,
): INodeInputSlot | undefined {
  return node.getSlotFromWidget(widget)
}

export function promotedInputWidget(input: INodeInputSlot): IBaseWidget | null {
  const id = input.widgetId
  if (!id) return null
  const store = useWidgetValueStore()
  return {
    get name() {
      return store.getWidget(id)?.name ?? input.name
    },
    get label() {
      return store.getWidget(id)?.label ?? input.label ?? input.name
    },
    set label(next) {
      const state = store.getWidget(id)
      if (state) state.label = next
    },
    get y() {
      return store.getWidget(id)?.y ?? 0
    },
    set y(next) {
      const state = store.getWidget(id)
      if (state) state.y = next
    },
    widgetId: id,
    get type() {
      return store.getWidget(id)?.type ?? 'text'
    },
    get options() {
      return store.getWidget(id)?.options ?? {}
    },
    set options(next) {
      store.setOptions(id, next)
    },
    get value() {
      return store.getWidget(id)?.value
    },
    set value(next) {
      store.setValue(id, next)
    },
    callback(next) {
      store.setValue(id, next)
    },
  }
}

export function promotedInputWidgets(node: LGraphNode): IBaseWidget[] {
  return node.inputs.flatMap((input) => {
    const widget = promotedInputWidget(input)
    return widget ? [widget] : []
  })
}
