/**
 * Turns a name typed for Save / Save As into one the userdata API accepts.
 *
 * Cloud rejects any path that contains `..` with a 403, and an empty path
 * segment (a leading or doubled `/`) is rejected too. Names such as
 * `Portrait.` (saved as `Portrait..json`) or `aivideo...` hit that on every
 * save. Each folder/name segment is trimmed, runs of dots collapse to one dot,
 * leading and trailing dots and spaces are dropped, and empty segments are
 * removed.
 *
 * @returns the cleaned name, or `null` when nothing usable is left.
 */
export function normalizeWorkflowSaveName(name: string): string | null {
  const segments = name
    .split('/')
    .map((segment) =>
      segment.replace(/\.{2,}/g, '.').replace(/^[\s.]+|[\s.]+$/g, '')
    )
    .filter((segment) => segment.length > 0)
  return segments.length > 0 ? segments.join('/') : null
}
