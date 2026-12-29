type ChipKeyOutcome =
  | { kind: 'ignored'; highlighted: string | undefined }
  | { kind: 'handled'; highlighted: string | undefined; removed?: string }

function neighborAfterRemoval(ids: string[], index: number) {
  return index === ids.length - 1 ? ids[index - 1] : ids[index + 1]
}

/** Next chip highlight for a key pressed in the search field with the caret at its start. */
export function chipKeyOutcome(
  ids: string[],
  highlighted: string | undefined,
  key: string,
): ChipKeyOutcome {
  const index = highlighted === undefined ? -1 : ids.indexOf(highlighted)
  const last = ids.at(-1)
  if (last === undefined) return { kind: 'ignored', highlighted: undefined }

  switch (key) {
    case 'Backspace':
    case 'Delete':
      if (index >= 0)
        return {
          kind: 'handled',
          highlighted: neighborAfterRemoval(ids, index),
          removed: ids[index],
        }
      return key === 'Backspace'
        ? { kind: 'handled', highlighted: last }
        : { kind: 'ignored', highlighted: undefined }
    case 'ArrowLeft':
      return {
        kind: 'handled',
        highlighted: index < 0 ? last : ids[Math.max(index - 1, 0)],
      }
    case 'ArrowRight':
      return index < 0
        ? { kind: 'ignored', highlighted: undefined }
        : { kind: 'handled', highlighted: ids[index + 1] }
    default:
      return { kind: 'ignored', highlighted: undefined }
  }
}
