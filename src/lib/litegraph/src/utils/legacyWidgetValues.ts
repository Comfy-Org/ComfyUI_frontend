/**
 * Converts `widgets_values` saved before serialisation skipped non-serialising
 * widgets into the compacted layout. The old serialiser wrote each value at
 * its widget's full index, leaving a nullish hole at every skipped slot and
 * ending at the last serialising widget.
 * Heuristic: there is no format tag to distinguish the two layouts. An array
 * whose length matches the current serialising widget count is always read as
 * compacted. `configure()` applies it only to nodes without a node def;
 * node-def nodes are migrated by `migrateWidgetsValues()` instead.
 *
 * @param serializes `serialize !== false` for each widget, in widget order
 */
export function compactLegacyWidgetValues<T>(
  serializes: readonly boolean[],
  savedValues: T[]
): T[] {
  const lastSerialising = serializes.lastIndexOf(true)
  if (
    savedValues.length <= lastSerialising ||
    savedValues.length > serializes.length
  )
    return savedValues
  const skippedIndices = serializes.flatMap((serialises, index) =>
    !serialises && index < savedValues.length ? [index] : []
  )
  const isLegacy =
    skippedIndices.some((index) => index < lastSerialising) &&
    skippedIndices.every((index) => savedValues[index] == null)
  return isLegacy
    ? savedValues.filter((_, index) => serializes[index])
    : savedValues
}
