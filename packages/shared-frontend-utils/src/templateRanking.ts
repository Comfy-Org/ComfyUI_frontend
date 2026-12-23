const SEARCH_RANK_SATURATION = 1000

const SEARCH_RANK_DEAD_ZONE = 5

export function searchRankBoost(searchRank: number | undefined): number {
  if (!searchRank || Math.abs(searchRank) <= SEARCH_RANK_DEAD_ZONE) return 0
  const magnitude = Math.min(
    1,
    Math.log1p(Math.abs(searchRank)) / Math.log1p(SEARCH_RANK_SATURATION),
  )
  return Math.sign(searchRank) * magnitude
}

const DAY_MS = 24 * 60 * 60 * 1000

function signedUnitToUnitInterval(value: number): number {
  return (value + 1) / 2
}
const NEUTRAL_FRESHNESS = 0.5

export function templateFreshness(
  date: string | undefined,
  now: number,
): number {
  if (!date) return NEUTRAL_FRESHNESS
  const added = new Date(date).getTime()
  if (isNaN(added)) return NEUTRAL_FRESHNESS
  const daysSinceAdded = (now - added) / DAY_MS
  return Math.max(0.1, 1.0 / (1 + daysSinceAdded / 90))
}

export function recommendedScore(
  template: { date?: string; searchRank?: number; usage?: number },
  largestUsage: number | undefined,
  now: number,
): number {
  const usage = largestUsage ? (template.usage ?? 0) / largestUsage : 0
  const curation = signedUnitToUnitInterval(
    searchRankBoost(template.searchRank),
  )
  const freshness = templateFreshness(template.date, now)
  return usage * 0.5 + curation * 0.3 + freshness * 0.2
}
