import { resolveNodeDefText } from '@/i18n'
import type { LGraphGroup } from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

type NodeTitleInfo = {
  title?: string | number | null
  type?: string | number | null
}

type ResolveNodeDisplayNameOptions = {
  emptyLabel: string
  untitledLabel: string
}

export function resolveNodeDisplayName(
  node: NodeTitleInfo | null | undefined,
  options: ResolveNodeDisplayNameOptions,
): string {
  if (!node) return options.emptyLabel

  const title = (node.title ?? '').toString().trim()
  if (title.length > 0) return title

  const nodeType = (node.type ?? '').toString().trim() || options.untitledLabel
  return resolveNodeDefText('display_name', nodeType)
}

/** Applies a trimmed, non-empty, changed title to a node or group; returns whether it changed. */
export function renameGraphItem(
  item: LGraphNode | LGraphGroup,
  title: string,
): boolean {
  const trimmedTitle = title.trim()
  if (!trimmedTitle || trimmedTitle === item.title) return false

  item.title = trimmedTitle
  if (item instanceof LGraphNode && item.isSubgraphNode()) {
    item.subgraph.name = trimmedTitle
  }
  useCanvasStore().canvas?.setDirty(true, true)
  return true
}
