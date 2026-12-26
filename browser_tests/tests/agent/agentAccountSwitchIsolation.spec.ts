import type { AgentMessage } from '@comfyorg/ingest-types'
import { agentConsentAccountSwitchTest as test } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

const THREAD_ID = 'd4c016c4-3b8c-44cf-97de-1ae27e43e718'
const TURN_ID = '3818ba00-d772-4a3f-98c1-9312725b577d'
const ACCOUNT_A_MESSAGE = 'Message sent as the boot account'
const ACCOUNT_A_DRAFT = 'Unsent draft typed as the boot account'
const ACCOUNT_B_COACH_SEEN_KEY = StorageKeys.agentOnboarded(
  agentStorageScope('personal', 'test-user-b'),
)

test.describe(
  'Agent panel after an account switch in an open browser',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ agentConsentWebSession: true })

    test("does not show the previous account's thread or composer draft", async ({
      comfyPage,
      agentPanel,
      accountSwitch,
      page,
    }) => {
      await page.route(
        `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
        (route) =>
          route.fulfill(
            jsonRoute({
              key: AGENT_CONSENT_SETTING_ID,
              value: true,
              updated_at: '2026-09-09T00:00:00Z',
            }),
          ),
      )
      const transcript: AgentMessage[] = [
        {
          id: 'user-1',
          thread_id: THREAD_ID,
          turn_id: TURN_ID,
          seq: 1,
          role: 'user',
          status: 'complete',
          content: { text: ACCOUNT_A_MESSAGE },
        },
      ]
      let threadReads = 0
      await page.route('**/api/agent/threads/*/messages', (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        threadReads += 1
        return route.fulfill(jsonRoute(transcript))
      })
      const popover = comfyPage.currentUserPopover

      async function expectSignedInAs(email: string): Promise<void> {
        await popover.open()
        await expect(
          popover.root.getByText(email, { exact: true }),
        ).toBeVisible()
        await popover.close()
      }

      await test.step('The boot account chats and leaves an unsent draft', async () => {
        await comfyPage.featureFlags.setServerFlagsPersistent({
          agent: { state: 'ready' },
        })
        await agentPanel.open()
        await agentPanel.sendMessage(ACCOUNT_A_MESSAGE)
        await agentPanel.composer.fill(ACCOUNT_A_DRAFT)
        await expect(agentPanel.composer).toHaveText(ACCOUNT_A_DRAFT)
      })

      await test.step("The open panel drops A's draft when B signs in", async () => {
        await page.evaluate(
          (key) => localStorage.setItem(key, 'true'),
          ACCOUNT_B_COACH_SEEN_KEY,
        )
        await accountSwitch.signInInAnotherTab('B')
        await expectSignedInAs('account-b@test.comfy.org')
        await expect(agentPanel.composer).toHaveText('')
        await expect(agentPanel.root).not.toContainText(ACCOUNT_A_DRAFT)
      })

      await test.step("Account B's panel restores nothing of A's after a reload", async () => {
        const readsBeforeReload = threadReads
        await page.reload()
        await comfyPage.waitForAppReady()
        await expectSignedInAs('account-b@test.comfy.org')
        await agentPanel.open()
        await expect(page.getByTestId('agent-empty-state')).toBeVisible()
        expect(threadReads).toBe(readsBeforeReload)
        await expect(agentPanel.composer).toHaveText('')
        await expect(agentPanel.userMessageBubbles).toHaveCount(0)
        await expect(agentPanel.root).not.toContainText(ACCOUNT_A_MESSAGE)
        await expect(agentPanel.root).not.toContainText(ACCOUNT_A_DRAFT)
      })
    })
  },
)
