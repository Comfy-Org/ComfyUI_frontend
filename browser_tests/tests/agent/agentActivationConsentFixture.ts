import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

export const savedChatTest = agentTest.extend({
  page: async ({ page }, use) => {
    await page.route('**/api/agent/threads?*', (route) =>
      route.fulfill(
        jsonRoute(agentThreadPage([agentThreadSummary('th-1', 'Saved chat')])),
      ),
    )
    await page.route('**/api/agent/threads/th-1/messages*', (route) =>
      route.fulfill(jsonRoute(agentUserTranscript('th-1', '', 'Build a duck'))),
    )
    await use(page)
  },
})
