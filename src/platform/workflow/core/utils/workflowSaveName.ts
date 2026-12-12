function isEdgeChar(char: string): boolean {
  return char === '.' || char.trim() === ''
}

function trimDotsAndSpaces(segment: string): string {
  let start = 0
  let end = segment.length
  while (start < end && isEdgeChar(segment[start])) start++
  while (end > start && isEdgeChar(segment[end - 1])) end--
  return segment.slice(start, end)
}

/**
 * Cleans a Save / Save As name into a path the userdata API accepts.
 * @returns the cleaned name, or `null` when nothing usable is left.
 */
export function normalizeWorkflowSaveName(name: string): string | null {
  const segments = name
    .split('/')
    .map((segment) => trimDotsAndSpaces(segment.replace(/\.{2,}/g, '.')))
    .filter((segment) => segment.length > 0)
  return segments.length > 0 ? segments.join('/') : null
}
