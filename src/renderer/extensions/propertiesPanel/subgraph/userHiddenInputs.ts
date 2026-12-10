import { refreshPromotedWidgetRendering } from '@/core/graph/subgraph/promotionUtils'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { isRestorableInPanel } from '@/types/widgetVisibility'
import type { WidgetVisibilityComponent } from '@/types/widgetVisibility'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'

/** Whether a promoted input belongs in "Hidden on this node": the user hid it and Show can bring it back. */
export function isHiddenOnNode(
  visibility: WidgetVisibilityComponent | undefined
): boolean {
  return (
    visibility?.suppression.byUser === true && isRestorableInPanel(visibility)
  )
}

/** Whether Hide input is offered for this promoted input on this instance. */
export function canHideHostInput(
  host: SubgraphNode,
  input: INodeInputSlot
): boolean {
  if (!input.widgetId || input.link != null) return false
  if (host.isInputHidden(input.name)) return false
  const visibility = useWidgetValueStore().getWidgetVisibility(input.widgetId)
  if (!visibility) return false
  return isRestorableInPanel(visibility)
}

/** Runs `change` as one undo step; nested calls fold into the outer step. */
export function recordUndoStep(change: () => void): void {
  const changeTracker = useWorkflowStore().activeWorkflow?.changeTracker
  changeTracker?.beforeChange()
  try {
    change()
  } finally {
    changeTracker?.afterChange()
  }
}

/** Hide one promoted input on this instance as its own undo step; the node keeps its size. */
export function hideHostInput(host: SubgraphNode, inputName: string): void {
  if (host.isInputHidden(inputName)) return
  recordUndoStep(() => host.hideInput(inputName))
}

/** Show one hidden promoted input as its own undo step and grow the node to fit it. */
export function showHostInput(host: SubgraphNode, inputName: string): void {
  if (!host.isInputHidden(inputName)) return
  recordUndoStep(() => host.showInput(inputName))
  refreshPromotedWidgetRendering([host])
}
