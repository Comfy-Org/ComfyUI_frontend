import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { promotedInputSource } from '@/core/graph/subgraph/promotedInputWidget'
import { resolveConcretePromotedWidget } from '@/core/graph/subgraph/resolveConcretePromotedWidget'
import { asAutomaticWidgetWrite } from '@/core/graph/widgets/automaticWidgetWrite'
import {
  isValueControlWidget,
  nextValueForLinkedTarget,
} from '@/core/graph/widgets/valueControl'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'

interface PromotedControlTarget {
  hostWidget: IBaseWidget
  linkedWidgets: IBaseWidget[]
}

function collectPromotedControlTargets(
  node: LGraphNode,
): PromotedControlTarget[] {
  if (!node.isSubgraphNode()) return []

  const targets: PromotedControlTarget[] = []
  for (const [index, input] of node.inputs.entries()) {
    if (!input.widgetId) continue

    if (node.isInputConnected(index)) continue

    const source = promotedInputSource(node, input)
    if (!source) continue

    const resolution = resolveConcretePromotedWidget(
      node,
      source.nodeId,
      source.widgetName,
    )
    if (resolution.status !== 'resolved') continue

    const { linkedWidgets } = resolution.resolved.widget
    if (!linkedWidgets?.some(isValueControlWidget)) continue

    const hostWidget = node.getWidgetFromSlot(input)
    if (!hostWidget) continue

    targets.push({ hostWidget, linkedWidgets })
  }
  return targets
}

function applyTarget(target: PromotedControlTarget, nodeId: unknown): void {
  const next = nextValueForLinkedTarget({
    target: target.hostWidget,
    linkedWidgets: target.linkedWidgets,
    nodeId,
  })
  if (next === undefined) return

  asAutomaticWidgetWrite(() => {
    target.hostWidget.value = next
    target.hostWidget.callback?.(next)
  })
}

function controlValueRunBefore(): boolean {
  return useSettingStore().get('Comfy.WidgetControlMode') === 'before'
}

const executedWidgets = new WeakSet<IBaseWidget>()

export function applyPromotedWidgetControl(
  node: LGraphNode,
  phase: 'beforeQueued' | 'afterQueued',
): void {
  const runBefore = controlValueRunBefore()
  if (phase === 'beforeQueued' && !runBefore) return
  if (phase === 'afterQueued' && runBefore) return

  for (const target of collectPromotedControlTargets(node)) {
    if (phase === 'afterQueued') {
      applyTarget(target, node.id)
      continue
    }

    if (executedWidgets.has(target.hostWidget)) {
      applyTarget(target, node.id)
    }
    executedWidgets.add(target.hostWidget)
  }
}
