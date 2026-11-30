import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

/**
 * Detects `widgets_values` saved before serialisation skipped non-serialising
 * widgets, where each value sits at its widget's full-array index and every
 * skipped widget's slot is a nullish hole.
 * Heuristic: there is no format tag to distinguish the two layouts.
 */
export function isLegacyFullIndexedWidgetValues(
  widgets: readonly IBaseWidget[],
  savedValues: readonly unknown[]
): boolean {
  if (savedValues.length !== widgets.length) return false
  const skippedIndices = widgets.flatMap((widget, index) =>
    widget.serialize === false ? [index] : []
  )
  return (
    skippedIndices.length > 0 &&
    skippedIndices.every((index) => savedValues[index] == null)
  )
}
