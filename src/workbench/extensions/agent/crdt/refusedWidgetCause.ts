import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useNodeDefStore } from '@/stores/nodeDefStore'

/**
 * Why the doc host may not know a widget a human wrote to. A closed set of
 * lowercase tokens, because Desktop forwards only `[a-z0-9_]` token values:
 * no class or widget name leaves the machine on that path.
 *
 * - `suffixed_name`: the name ends in `#N`, a duplicate-name widget such as
 *   `control_after_generate#1`.
 * - `undeclared_widget`: on the live node but not in its definition, which is
 *   what a late-mounted extension widget looks like.
 * - `declared_input`: the definition declares it, so the host's form for the
 *   node is the stale side.
 * - `no_live_widget` / `no_live_node` / `no_node_def`: not attributable here.
 */
type RefusedWidgetCause =
  | 'suffixed_name'
  | 'undeclared_widget'
  | 'declared_input'
  | 'no_live_widget'
  | 'no_live_node'
  | 'no_node_def'

const SUFFIXED_NAME = /#\d+$/

export function refusedWidgetCause(
  node: LGraphNode | undefined,
  widgetName: string
): RefusedWidgetCause {
  if (SUFFIXED_NAME.test(widgetName)) return 'suffixed_name'
  if (!node) return 'no_live_node'
  if (!node.widgets?.some((widget) => widget.name === widgetName))
    return 'no_live_widget'
  const nodeDefStore = useNodeDefStore()
  if (!nodeDefStore.fromLGraphNode(node)) return 'no_node_def'
  return nodeDefStore.getInputSpecForWidget(node, widgetName)
    ? 'declared_input'
    : 'undeclared_widget'
}
