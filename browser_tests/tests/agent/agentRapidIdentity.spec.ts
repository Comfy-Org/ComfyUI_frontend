import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { agentTest as test } from '@e2e/fixtures/agentPanelFixture'
import { WEB_SESSION } from '@e2e/fixtures/data/webSession'
import { addLoadImageNode } from '@e2e/fixtures/data/agent/agentRemoteApply'
import { AgentRemoteApplyHarness } from '@e2e/fixtures/helpers/AgentRemoteApplyHarness'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

async function switchAccount(page: Page, reverse: boolean) {
  await page.evaluate(
    ({ session, reverse }) => {
      const stores =
        document.getElementById('vue-app')?.__vue_app__?.config.globalProperties
          .$pinia._s
      const auth = stores?.get('auth')
      const web = stores?.get('cloudWebSession')
      if (!auth || !web) throw new Error('Missing Cloud auth stores')
      localStorage.setItem(
        'Comfy.AgentPanel.onboarded.account-b.ws-personal',
        'true'
      )
      auth.currentUser = null
      const signedOut = { phase: 'signed_out' }
      const signedIn = { phase: 'signed_in', session }
      web.state = reverse ? signedIn : signedOut
      web.state = reverse ? signedOut : signedIn
    },
    {
      session: {
        ...WEB_SESSION,
        user: { ...WEB_SESSION.user, id: reverse ? 'account-a' : 'account-b' }
      },
      reverse
    }
  )
}

test(
  'Cloud follows the final account in a rapid switch',
  {
    tag: ['@cloud', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25370'
    }
  },
  async ({ page }) => {
    const agent = new AgentRemoteApplyHarness(page)
    await agent.setUp()
    await agent.openAndTarget()
    await expect(agent.agentPanel.composer).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Current user' })
    ).toBeVisible()
    await agent.agentPanel.composer.fill('Private draft for A')
    await page.route('**/api/agent/identity', (route) =>
      route.fulfill(
        jsonRoute({ workspace_id: 'ws-personal', user_id: 'account-b' })
      )
    )
    await switchAccount(page, false)
    await expect.soft(agent.panel).not.toContainText('Private draft for A')
    await agent.sendPrompt('Add an image for B')
    await agent.hostSocket.waitForSubscribe()
    agent.applyAndBroadcast([addLoadImageNode(7012345, 0)])
    await expect(agent.node(7012345)).toBeVisible()
    await switchAccount(page, true)
    await expect(
      page.getByRole('button', { name: 'Current user' })
    ).toBeHidden()
    await expect(agent.panel).not.toContainText('Add an image for B')
  }
)
