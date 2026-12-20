import type { AgentSkillListResponse } from '@comfyorg/ingest-types'

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

export const LOADER_SKILL = 'checkpoint-loader'
export const SAMPLER_SKILL = 'sampler-tuning'

function skill(name: string): AgentSkillListResponse['skills'][number] {
  return {
    id: `${name}-id`,
    name,
    description: `The ${name} skill.`,
    body: 'Reply briefly; do not run workflows.',
    body_hash: 'd'.repeat(64),
    created_at: '2026-12-09T00:00:00Z',
    updated_at: '2026-12-09T00:00:00Z',
  }
}

const SKILLS: AgentSkillListResponse = {
  skills: [skill(LOADER_SKILL), skill(SAMPLER_SKILL)],
}

export const agentSkillSearchTest = agentTest.extend({
  page: async ({ page }, use) => {
    await page.route('**/api/agent/skills', (route) =>
      route.fulfill(jsonRoute(SKILLS)),
    )
    await use(page)
  },
})
