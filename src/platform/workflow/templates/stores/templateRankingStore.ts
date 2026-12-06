import { defineStore } from 'pinia'
import { ref } from 'vue'

import { searchRankBoost } from '@comfyorg/shared-frontend-utils/templateRanking'

export const useTemplateRankingStore = defineStore('templateRanking', () => {
  const largestUsageScore = ref<number>()

  const normalizeUsageScore = (usage: number): number => {
    const largest = largestUsageScore.value
    return largest ? usage / largest : 0
  }

  const computeFreshness = (dateStr: string | undefined): number => {
    if (!dateStr) return 0.5

    const date = new Date(dateStr)
    if (isNaN(date.getTime())) return 0.5

    const daysSinceAdded = (Date.now() - date.getTime()) / (1000 * 60 * 60 * 24)
    return Math.max(0.1, 1.0 / (1 + daysSinceAdded / 90))
  }

  const computeDefaultScore = (
    dateStr: string | undefined,
    searchRank: number | undefined,
    usage: number = 0
  ): number => {
    const curation = (searchRankBoost(searchRank) + 1) / 2
    const freshness = computeFreshness(dateStr)

    return normalizeUsageScore(usage) * 0.5 + curation * 0.3 + freshness * 0.2
  }

  return {
    largestUsageScore,
    computeFreshness,
    computeDefaultScore
  }
})
