import type { MenuOption } from '@/composables/graph/menuOption'
import { t } from '@/i18n'
import type {
  IContextMenuValue,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { options } from '@/workbench/extensions/agent/proto/des1270'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { useCanvasAgentComposer } from './useCanvasAgentComposer'

const ASK_ICON = 'icon-[lucide--astroid]'

function askAbout(nodes: readonly LGraphNode[]): void {
  const canvas = useCanvasStore().getCanvas()
  const selected = new Set(canvas.selectedItems)
  if (nodes.length !== selected.size || nodes.some((n) => !selected.has(n)))
    canvas.selectNodes([...nodes])
  useCanvasAgentComposer().openFor(nodes)
}

/** The nodes a node menu acts on: the selection when it includes `node`, else just `node`. */
export function menuTargets(
  node: LGraphNode | undefined,
  selection: readonly LGraphNode[]
): LGraphNode[] {
  if (!node) return [...selection]
  return selection.includes(node) ? [...selection] : [node]
}

/** "Ask agent" for the node menu, or undefined while the agent is off. */
export function askAgentMenuOption(
  nodes: readonly LGraphNode[]
): MenuOption | undefined {
  if (!useAgentPanelStore().enabled || !nodes.length) return undefined
  if (options.value.nodeMenuAsk === 'off' || options.value.reveal === 'off')
    return undefined
  return {
    label: t('agent.canvas.askAgent'),
    icon: ASK_ICON,
    action: () => askAbout(nodes)
  }
}

/** "Ask agent" for the classic canvas right-click menu, through the extension hook. */
export function askAgentContextMenuItems(
  node: LGraphNode
): IContextMenuValue[] {
  const selection = [...useCanvasStore().getCanvas().selectedItems].filter(
    isLGraphNode
  )
  const option = askAgentMenuOption(menuTargets(node, selection))
  return option ? [{ content: option.label, callback: option.action }] : []
}
