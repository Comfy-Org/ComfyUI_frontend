import { defineStore } from 'pinia'
import { ref } from 'vue'

import {
  recommendedScore,
  templateFreshness,
} from '@comfyorg/shared-frontend-utils/templateRanking'

export const useTemplateRankingStore = defineStore('templateRanking', () => {
  const largestUsageScore = ref<number>()

  const computeFreshness = (dateStr: string | undefined): number =>
    templateFreshness(dateStr, Date.now())

  const computeDefaultScore = (
    dateStr: string | undefined,
    searchRank: number | undefined,
    usage: number = 0,
  ): number =>
    recommendedScore(
      { date: dateStr, searchRank, usage },
      largestUsageScore.value,
      Date.now(),
    )

  return {
    largestUsageScore,
    computeFreshness,
    computeDefaultScore,
  }
})
