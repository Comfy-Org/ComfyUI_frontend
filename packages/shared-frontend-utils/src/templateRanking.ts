const SEARCH_RANK_SATURATION = 1000

const SEARCH_RANK_DEAD_ZONE = 5

export function searchRankBoost(searchRank: number | undefined): number {
  if (!searchRank || Math.abs(searchRank) <= SEARCH_RANK_DEAD_ZONE) return 0
  const magnitude = Math.min(
    1,
    Math.log1p(Math.abs(searchRank)) / Math.log1p(SEARCH_RANK_SATURATION)
  )
  return Math.sign(searchRank) * magnitude
}
