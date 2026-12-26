import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { pick } from 'es-toolkit'
import { toRaw } from 'vue'

import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { isHiddenInputSlot } from '@/lib/litegraph/src/node/hiddenInputSlot'
import { widgetRenderer } from '@/lib/litegraph/src/utils/widget'
import { getWidgetSizing } from '@/lib/litegraph/src/utils/widgetLayout'
import { useThemeStore } from '@/platform/theme/themeStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import {
  deriveWidgetVisibility,
  participatesInCanvasLayout,
} from '@/types/widgetVisibility'

const builtInLayout = pick(LGraphNode.prototype, [
  'arrange',
  'getInputPos',
  'getOutputPos',
  'getLayoutWidgets',
])

function hasBuiltInLayout(node: LGraphNode): boolean {
  return (
    node.arrange === builtInLayout.arrange &&
    node.getInputPos === builtInLayout.getInputPos &&
    node.getOutputPos === builtInLayout.getOutputPos &&
    node.getLayoutWidgets === builtInLayout.getLayoutWidgets
  )
}

function pushWidgetState(
  state: unknown[],
  node: LGraphNode,
  widget: IBaseWidget,
): void {
  const visibility = toRaw(widget.visibility)
  const sizing = getWidgetSizing(widget, node)
  state.push(
    widget,
    widget.name,
    widget.y,
    widget.computedHeight,
    visibility,
    participatesInCanvasLayout(visibility ?? deriveWidgetVisibility(widget)),
    widgetRenderer(widget),
  )
  if (sizing) state.push(...Object.entries(sizing).flat())
}

function pushInputState(
  state: unknown[],
  node: LGraphNode,
  input: INodeInputSlot,
): void {
  const { boundingRect, pos, widget, _widget } = toRaw(input)
  state.push(
    widget?.name,
    _widget,
    pos?.[0],
    pos?.[1],
    boundingRect[0],
    boundingRect[1],
    isHiddenInputSlot(node, input),
  )
}

function readLayoutState(node: LGraphNode): unknown[] {
  const { graph, pos, renderingSize } = node
  const rootGraphId = graph?.rootGraph.id
  const state: unknown[] = [
    LiteGraph.NODE_TITLE_HEIGHT,
    LiteGraph.NODE_SLOT_HEIGHT,
    LiteGraph.NODE_WIDGET_HEIGHT,
    LiteGraph.NODE_WIDGET_GAP,
    useThemeStore().activeTheme,
    rootGraphId && layoutStore.derivedSlotAnchorsOf(rootGraphId, node.id),
    graph,
    rootGraphId,
    node.id,
    node.type,
    node.title_mode,
    pos[0],
    pos[1],
    node.size[0],
    renderingSize[0],
    node.bodyHeight,
    node.widgets_start_y,
    node.widgets_up,
    node.freeWidgetSpace,
  ]
  const inputs: readonly (INodeInputSlot | undefined)[] = toRaw(node.inputs)
  for (const input of inputs) {
    state.push(input)
    if (input) pushInputState(state, node, input)
  }
  for (const output of toRaw(node.outputs)) {
    const { boundingRect } = toRaw(output)
    state.push(output, boundingRect[0], boundingRect[1])
  }
  for (const widget of toRaw(node.widgets ?? []))
    pushWidgetState(state, node, widget)
  return state
}

function isSameState(a: readonly unknown[], b: readonly unknown[]): boolean {
  return (
    a.length === b.length &&
    a.every((value, index) => Object.is(value, b[index]))
  )
}

const stateBeforeArrange = new WeakMap<LGraphNode, readonly unknown[]>()

export function arrangeChangedNode(node: LGraphNode): void {
  node._setConcreteSlots()
  if (node.collapsed) return

  const state = readLayoutState(node)
  const previous = stateBeforeArrange.get(node)
  if (
    previous &&
    !node._widgetSlotsDirty &&
    hasBuiltInLayout(node) &&
    isSameState(previous, state)
  )
    return

  node.arrange()
  stateBeforeArrange.set(node, state)
}
