export const MAX_UNTITLED_ATTEMPTS = 20

export function nextUntitledNumber(
  existingNames: Iterable<string>,
  formatName: (number: number) => string,
  startFrom = 1,
): number {
  const taken = new Set(
    Array.from(existingNames, (name) => name.trim().toLowerCase()),
  )
  let candidate = startFrom
  while (taken.has(formatName(candidate).trim().toLowerCase())) {
    const next = candidate + 1
    if (
      formatName(next).trim().toLowerCase() ===
      formatName(candidate).trim().toLowerCase()
    ) {
      return next
    }
    candidate = next
  }
  return candidate
}
