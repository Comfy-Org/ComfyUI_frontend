import { isValueControlMode } from '@/core/graph/widgets/controlWidget'
import { asAutomaticWidgetWrite } from '@/core/graph/widgets/automaticWidgetWrite'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { findNodeInHierarchy } from '@/utils/graphTraversalUtil'
import { parseWidgetId, widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { computeNextControlledValue } from './valueControl'

type WidgetControlPhase = 'beforeQueued' | 'afterQueued'

/** A control widget, with the widget on its own node that it was created for. */
export interface WidgetControl {
  node: LGraphNode
  widget: IBaseWidget
  target: IBaseWidget
}

interface ControlTarget {
  node: LGraphNode
  widget: IBaseWidget
}

const queuedWidgets = new WeakSet<IBaseWidget>()

function takesValueFromLink({ node, widget }: ControlTarget): boolean {
  return node.inputs.some(
    (input, index) =>
      input.widget?.name === widget.name && node.isInputConnected(index)
  )
}

function promotedTargetIds(
  rootGraph: LGraph,
  { node, widget }: WidgetControl
): readonly WidgetId[] {
  const controlId = widgetId(rootGraph.id, node.id, widget.name)
  return (
    useWidgetValueStore().getWidgetControls(rootGraph.id).get(controlId) ?? []
  )
}

function hostTarget(
  rootGraph: LGraph,
  targetId: WidgetId
): ControlTarget | undefined {
  const node = findNodeInHierarchy(rootGraph, parseWidgetId(targetId).nodeId)
  const input = node?.inputs.find((input) => input.widgetId === targetId)
  const widget = node && input && node.getWidgetFromSlot(input)
  return widget ? { node, widget } : undefined
}

function advance(
  target: ControlTarget,
  control: WidgetControl,
  phase: WidgetControlPhase
): void {
  const runsBefore =
    useSettingStore().get('Comfy.WidgetControlMode') === 'before'
  const isHost = target.widget !== control.target
  const firstRunOwner = isHost ? target.widget : control.widget
  const isFirstRun = !queuedWidgets.has(firstRunOwner)
  if (phase === 'beforeQueued' && (runsBefore || !isHost)) {
    queuedWidgets.add(firstRunOwner)
  }
  if (runsBefore !== (phase === 'beforeQueued')) return
  if (runsBefore && isFirstRun) return
  if (takesValueFromLink(target)) return
  const mode = control.widget.value
  if (!isValueControlMode(mode)) return
  const filter = control.target.linkedWidgets?.find(
    (linked) => linked !== control.widget && linked.type === 'string'
  )?.value
  const next = computeNextControlledValue(target.widget, mode, {
    comboFilter: typeof filter === 'string' ? filter : undefined,
    nodeId: target.node.id
  })
  if (next === undefined) return

  asAutomaticWidgetWrite(() => {
    target.widget.value = next
    target.widget.callback?.(next)
  })
}

/**
 * Advances every widget a control drives that holds its own value, in the
 * queue phase the control mode setting selects. Before queueing, the first
 * prompt of a control, and of each promoted host, leaves the value as shown.
 */
export function runWidgetControl(
  control: WidgetControl,
  phase: WidgetControlPhase
): void {
  const { node, widget, target } = control
  if (!target.linkedWidgets?.includes(widget)) return
  advance({ node, widget: target }, control, phase)

  const rootGraph = node.graph?.rootGraph
  if (!rootGraph) return
  for (const targetId of promotedTargetIds(rootGraph, control)) {
    const host = hostTarget(rootGraph, targetId)
    if (host) advance(host, control, phase)
  }
}
