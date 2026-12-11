import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

/** Sets a model widget's value and notifies its callback and node, as a user pick would. */
export function applyModelWidgetValue(
  node: LGraphNode,
  widget: IBaseWidget,
  value: string
): void {
  const oldValue = widget.value
  widget.value = value
  widget.callback?.(value, undefined, node)
  node.onWidgetChanged?.(widget.name, value, oldValue, widget)
}
