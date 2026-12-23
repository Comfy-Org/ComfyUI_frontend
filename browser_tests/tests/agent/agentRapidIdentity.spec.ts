import {
  restoredTargetlessAgentThreadTest as drafts,
  agentTest as test,
} from '@e2e/fixtures/agentPanelFixture'
import { tabChatTransitionsTest as queued } from '@e2e/fixtures/agentTabChatTransitionsFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { addLoadImageNode } from '@e2e/fixtures/data/agent/agentRemoteApply'
import { WEB_SESSION } from '@e2e/fixtures/data/webSession'
import { AgentRemoteApplyHarness } from '@e2e/fixtures/helpers/AgentRemoteApplyHarness'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

function savedDrafts(page: Page) {
  return page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.startsWith('Comfy.Agent.ComposerDraft:'))
      .map(([, value]) => value)
      .join(''),
  )
}

async function switchAccount(page: Page, reverse: boolean) {
  await page.evaluate(
    ({ session, reverse, accountBCoachSeenKey }) => {
      const stores =
        document.getElementById('vue-app')?.__vue_app__?.config.globalProperties
          .$pinia._s
      const auth = stores?.get('auth')
      const web = stores?.get('cloudWebSession')
      if (!auth || !web) throw new Error('Missing Cloud auth stores')
      localStorage.setItem(accountBCoachSeenKey, 'true')
      auth.currentUser = null
      const signedOut = { phase: 'signed_out' }
      const signedIn = { phase: 'signed_in', session }
      web.state = reverse ? signedIn : signedOut
      web.state = reverse ? signedOut : signedIn
    },
    {
      session: {
        ...WEB_SESSION,
        user: { ...WEB_SESSION.user, id: reverse ? 'account-a' : 'account-b' },
      },
      reverse,
      accountBCoachSeenKey: StorageKeys.agentOnboarded(
        agentStorageScope('personal', 'account-b'),
      ),
    },
  )
}

test(
  'Cloud follows the final account in a rapid switch',
  {
    tag: ['@cloud', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25370',
    },
  },
  async ({ page }) => {
    const agent = new AgentRemoteApplyHarness(page)
    await agent.setUp()
    await agent.openAndTarget()
    await expect(agent.agentPanel.composer).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Current user' }),
    ).toBeVisible()
    await agent.agentPanel.composer.fill('Private draft for A')
    await page.route('**/api/agent/identity', (route) =>
      route.fulfill(
        jsonRoute({ workspace_id: 'ws-personal', user_id: 'account-b' }),
      ),
    )
    await switchAccount(page, false)
    await expect.soft(agent.panel).not.toContainText('Private draft for A')
    await agent.sendPrompt('Add an image for B')
    await agent.hostSocket.waitForSubscribe()
    agent.applyAndBroadcast([addLoadImageNode(7012345, 0)])
    await expect(agent.node(7012345)).toBeVisible()
    await switchAccount(page, true)
    await expect(
      page.getByRole('button', { name: 'Current user' }),
    ).toBeHidden()
    await expect(agent.panel).not.toContainText('Add an image for B')
  },
)

drafts.use({ agentComposerTurnCount: 1 })
for (const chat of ['blank', 'existing'] as const) {
  drafts(
    `Cloud isolates saved ${chat} drafts across accounts`,
    {
      tag: ['@cloud', '@vue-nodes'],
      annotation: {
        type: 'source',
        description:
          'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25370#discussion_r4980975187',
      },
    },
    async ({ page, agentComposerPanel: panel }) => {
      const tabs = new Topbar(page)
      const turn = panel.root.getByText(/Turn 1 is complete/)
      await expect(turn).toBeVisible()
      if (chat === 'blank') await panel.newChatButton.click()
      await page.route('**/api/upload/image', (route) =>
        route.fulfill(
          jsonRoute({ name: 'reference.png', subfolder: '', type: 'input' }),
        ),
      )
      await page.route('**/view?filename=reference.png&type=input*', (route) =>
        route.fulfill({ path: assetPath('image32x32.webp') }),
      )
      const image = panel.root.getByRole('group', {
        name: 'image32x32.webp',
        exact: true,
      })
      await panel.root
        .getByTestId('agent-file-input')
        .setInputFiles(assetPath('image32x32.webp'))
      await expect(image).toBeVisible()
      await panel.composer.fill('Only for A')
      async function leave() {
        if (chat === 'existing') await panel.newChatButton.click()
        else if ((await tabs.tabs.count()) === 1)
          await page
            .getByRole('button', {
              name: enMessages.sideToolbar.newBlankWorkflow,
              exact: true,
            })
            .click()
        else await tabs.tabs.nth(1).click()
        await expect(panel.composer).toHaveText('')
        await expect(image).toBeHidden()
      }
      async function revisit() {
        if (chat === 'existing') {
          await panel.openChatFromHistory(
            'Long composer performance conversation',
          )
          await expect(turn).toBeVisible()
        } else {
          await tabs.tabs.first().click()
          await expect(tabs.tabs.first().and(tabs.getActiveTab())).toBeVisible()
        }
      }
      await leave()
      await revisit()
      await expect(panel.composer).toHaveText('Only for A')
      await expect(image).toBeVisible()
      await leave()
      await page.route('**/api/agent/identity', (route) =>
        route.fulfill(
          jsonRoute({ workspace_id: 'ws-personal', user_id: 'account-b' }),
        ),
      )
      const saved = () => savedDrafts(page)
      await expect.poll(saved, { timeout: 2500 }).toContain('Only for A')
      const switched = page.waitForResponse('**/api/agent/identity')
      await switchAccount(page, false)
      await switched
      await expect.poll(saved, { timeout: 2500 }).not.toContain('Only for A')
      await revisit()
      await expect.soft(panel.composer).toHaveText('')
      await expect(image).toBeHidden()
    },
  )
}

drafts(
  'Cloud clears a draft while the panel is closed',
  {
    tag: ['@cloud', '@vue-nodes'],
    annotation: {
      type: 'source',
      description:
        'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25370#discussion_r4981567118',
    },
  },
  async ({ page, agentComposerPanel: panel }) => {
    await panel.newChatButton.click()
    await panel.composer.fill('Closed draft for A')
    await expect.poll(() => savedDrafts(page)).toContain('Closed draft for A')
    await panel.close()
    await panel.open()
    await expect(panel.composer).toHaveText('Closed draft for A')
    await panel.close()
    await page.route('**/api/agent/identity', (route) =>
      route.fulfill(
        jsonRoute({ workspace_id: 'ws-personal', user_id: 'account-b' }),
      ),
    )
    await switchAccount(page, false)
    await expect
      .poll(() => savedDrafts(page))
      .not.toContain('Closed draft for A')
    await panel.open()
    await expect(panel.composer).toHaveText('')
  },
)

queued(
  'Cloud discards the queued edit and underlying draft on account change',
  {
    tag: ['@cloud', '@vue-nodes'],
    annotation: {
      type: 'source',
      description:
        'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25370#discussion_r4981567132',
    },
  },
  async ({ page, tabChats }) => {
    const { panel } = tabChats
    await panel.sendMessage('Start for A')
    await expect(tabChats.working(0)).toBeVisible()
    await panel.composer.fill('Queued for A')
    await panel.sendButton.click()
    const queue = panel.root.getByTestId('agent-prompt-queue')
    await expect(queue).toContainText('Queued for A')
    await panel.composer.fill('Underlying draft for A')
    await queue
      .getByRole('button', { name: enMessages.agent.queue.edit })
      .click()
    await expect(panel.composer).toHaveText('Queued for A')
    await page.route('**/api/agent/identity', (route) =>
      route.fulfill(
        jsonRoute({ workspace_id: 'ws-personal', user_id: 'account-b' }),
      ),
    )
    const switched = page.waitForResponse('**/api/agent/identity')
    await switchAccount(page, false)
    await switched
    await expect(panel.composer).toHaveText('')
    await expect(queue).toBeHidden()
    await panel.openChatFromHistory('Portrait chat')
    await expect(panel.userMessageBubbles).toHaveText([
      'Portrait existing request',
      'Start for A',
    ])
    await expect(queue).toBeHidden()
    await expect(panel.composer).toHaveText('')
    await expect(panel.root).not.toContainText('Underlying draft for A')
  },
)
