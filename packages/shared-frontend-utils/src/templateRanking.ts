// Ceiling of the authored 0-1000 range (workflow_templates docs/SPEC.md).
const SEARCH_RANK_SATURATION = 1000

// Spans the retired 1-10 scale's demote band; no legacy value flips to promote.
const SEARCH_RANK_DEAD_ZONE = 5

/**
 * Curator intent as a signed strength in [-1, 1]. Unset, non-numeric, and any
 * rank within the dead zone are the same neutral baseline — most of the catalog
 * ships an explicit `"searchRank": 0` meaning "not curated", so 0 must not
 * demote. Promotion starts once the rank exceeds the dead zone and demotion
 * once it falls below the negative of it, each saturating at the cap.
 */
export function searchRankBoost(searchRank: number | undefined): number {
  if (!searchRank || Math.abs(searchRank) <= SEARCH_RANK_DEAD_ZONE) return 0
  const magnitude = Math.min(
    1,
    Math.log1p(Math.abs(searchRank)) / Math.log1p(SEARCH_RANK_SATURATION),
  )
  return Math.sign(searchRank) * magnitude
}

const DAY_MS = 24 * 60 * 60 * 1000
const NEUTRAL_FRESHNESS = 0.5

/** Freshness in [0.1, 1]: 1 on the day a template is added, about 0.5 after 90 days. */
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

/** The "recommended" sort score: usage x 0.5 + curation x 0.3 + freshness x 0.2. */
export function recommendedScore(
  template: { date?: string; searchRank?: number; usage?: number },
  largestUsage: number | undefined,
  now: number,
): number {
  const usage = largestUsage ? (template.usage ?? 0) / largestUsage : 0
  const curation = (searchRankBoost(template.searchRank) + 1) / 2
  const freshness = templateFreshness(template.date, now)
  return usage * 0.5 + curation * 0.3 + freshness * 0.2
}
