const HAS_TIME_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i
const HAS_TIME = /T\d{2}:\d{2}/

/**
 * Parses an asset timestamp to epoch milliseconds. The assets API can omit the
 * zone; such values are UTC, so they are not read as local time.
 */
export function parseAssetTimestamp(value: string): number {
  const asUtc =
    HAS_TIME.test(value) && !HAS_TIME_ZONE.test(value) ? `${value}Z` : value
  return Date.parse(asUtc)
}
