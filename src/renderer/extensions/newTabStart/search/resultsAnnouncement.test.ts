import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import en from '@/locales/en/main.json'

import { resultsAnnouncement } from './resultsAnnouncement'
import { groupStartScreenResults } from './startScreenResults'

const { t } = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en }
}).global

function templates(count: number): TemplateInfo[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `template-${index}`,
    mediaType: 'image',
    mediaSubtype: 'webp',
    description: ''
  }))
}

describe('resultsAnnouncement', () => {
  it.for([
    { matches: 1, canAskAgent: true, heard: '1 result, or ask the agent' },
    { matches: 3, canAskAgent: true, heard: '3 results, or ask the agent' },
    {
      matches: 0,
      canAskAgent: true,
      heard: 'No matches. You can ask the agent instead.'
    },
    { matches: 1, canAskAgent: false, heard: '1 result' },
    { matches: 3, canAskAgent: false, heard: '3 results' },
    { matches: 0, canAskAgent: false, heard: 'No matches' }
  ])(
    'says "$heard" for $matches matches, agent row $canAskAgent',
    ({ matches, canAskAgent, heard }) => {
      const results = groupStartScreenResults({
        recent: [],
        templates: templates(matches),
        canAskAgent
      })

      expect(resultsAnnouncement(results, t)).toBe(heard)
    }
  )
})
