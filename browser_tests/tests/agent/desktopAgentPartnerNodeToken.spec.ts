import { expect } from '@playwright/test'
import type { Page, Request } from '@playwright/test'

import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { desktopAgentConsentTest as test } from '@e2e/fixtures/desktopAgentConsentFixture'
import { AGENT_COACH_SEEN_KEY } from '@e2e/tests/agent/agentPanelMocks'

const PARTNER_NODE_TOKEN_HEADER = 'x-comfy-partner-node-token'

function isAgentMessagePost(request: Request): boolean {
  return (
    request.method() === 'POST' &&
    /\/api\/agent\/threads\/[^/]+\/messages$/.test(
      new URL(request.url()).pathname,
    )
  )
}

test.describe(
  "Desktop Agent sends Desktop's partner-node token",
  { tag: ['@desktop', '@ui'] },
  () => {
    test.use({
      desktopSignedIn: true,
      desktopPartnerNodeToken: 'desktop-partner-node-token',
      agentRemoteConfig: { partner_node_token: true },
      initialLocalStorage: { [AGENT_COACH_SEEN_KEY]: 'true' },
    })

    async function sendAndCaptureHeaders(
      page: Page,
      agentPanel: AgentPanel,
      postedMessages: string[],
    ): Promise<Record<string, string>> {
      const sent = page.waitForRequest(isAgentMessagePost)
      await agentPanel.open()
      await agentPanel.composer.fill('Run the partner node workflow')
      await agentPanel.sendButton.click()
      const headers = await (await sent).allHeaders()
      await expect.poll(() => postedMessages.length).toBe(1)
      await expect(page.getByTestId('desktop-host-sso')).toHaveCount(0)
      return headers
    }

    test('adds the partner-node token beside the sign-in credential', async ({
      comfyPage,
      agentPanel,
      postedMessages,
    }) => {
      const headers = await sendAndCaptureHeaders(
        comfyPage.page,
        agentPanel,
        postedMessages,
      )

      expect(headers['authorization']).toBe('Bearer mock-workspace-token')
      expect(headers[PARTNER_NODE_TOKEN_HEADER]).toBe(
        'desktop-partner-node-token',
      )
    })

    test.describe('when Desktop has no partner-node token', () => {
      test.use({ desktopPartnerNodeToken: null })

      test('still sends the turn with only the sign-in credential', async ({
        comfyPage,
        agentPanel,
        postedMessages,
      }) => {
        const headers = await sendAndCaptureHeaders(
          comfyPage.page,
          agentPanel,
          postedMessages,
        )

        expect(headers['authorization']).toBe('Bearer mock-workspace-token')
        expect(headers[PARTNER_NODE_TOKEN_HEADER]).toBeUndefined()
      })
    })

    test.describe('with the partner-node token flag off', () => {
      test.use({ agentRemoteConfig: { partner_node_token: false } })

      test('sends no partner-node token', async ({
        comfyPage,
        agentPanel,
        postedMessages,
      }) => {
        const headers = await sendAndCaptureHeaders(
          comfyPage.page,
          agentPanel,
          postedMessages,
        )

        expect(headers['authorization']).toBe('Bearer mock-workspace-token')
        expect(headers[PARTNER_NODE_TOKEN_HEADER]).toBeUndefined()
      })
    })
  },
)
