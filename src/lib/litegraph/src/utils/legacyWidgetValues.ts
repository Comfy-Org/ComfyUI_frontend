import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

/**
 * Detects `widgets_values` saved before serialisation skipped non-serialising
 * widgets, where each value sits at its widget's full-array index.
 * Length-based heuristic: there is no format tag to distinguish the two.
 */
export function isLegacyFullIndexedWidgetValues(
  widgets: readonly IBaseWidget[],
  savedValueCount: number
): boolean {
  const serialisingCount = widgets.filter((w) => w.serialize !== false).length
  return (
    savedValueCount === widgets.length && serialisingCount !== widgets.length
  )
}
