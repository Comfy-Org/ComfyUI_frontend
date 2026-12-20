const UNSAFE_FILENAME_CHARS = /[:*?"<>|\u0000-\u001f]/g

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

function cleanSegment(segment: string): string {
  return trimDotsAndSpaces(
    segment.replace(UNSAFE_FILENAME_CHARS, '_').replace(/\.{2,}/g, '.'),
  )
}

export function normalizeWorkflowSaveName(name: string): string | null {
  const segments = name
    .split(/[/\\]/)
    .map(cleanSegment)
    .filter((segment) => segment.length > 0)
  return segments.length > 0 ? segments.join('/') : null
}
