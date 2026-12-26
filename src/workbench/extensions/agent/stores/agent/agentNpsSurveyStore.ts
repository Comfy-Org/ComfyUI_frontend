import { defineStore } from 'pinia'
import { ref } from 'vue'

/** The score card's offer for this page, kept while the panel changes view. */
export const useAgentNpsSurveyStore = defineStore('agentNpsSurvey', () => {
  const offer = ref<'none' | 'open' | 'closed'>('none')
  const score = ref<number>()
  const reason = ref('')

  function open() {
    offer.value = 'open'
  }

  function close() {
    offer.value = 'closed'
    score.value = undefined
    reason.value = ''
  }

  return { offer, score, reason, open, close }
})
