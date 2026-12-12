import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentChatDeleteTest as test } from '@e2e/fixtures/agentChatDeleteFixture'

// FRONT-4418: https://linear.app/comfyorg/issue/FRONT-4418
// The delete-failure toast belongs to the panel that raised it.
test.describe(
  'Agent chat delete-failure toast lifecycle',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('closing the panel withdraws a pending delete-failure toast and keeps the chat', async ({
      page,
      agentPanel,
      chatDeleteServer,
      toast
    }) => {
      chatDeleteServer.setFailDeletes(true)
      await agentPanel.historyButton.click()

      const rowTitle = agentPanel.root.getByRole('button', {
        name: 'Duck workflow chat',
        exact: true
      })
      await expect(rowTitle).toBeVisible()
      await agentPanel.root
        .getByRole('button', { name: enMessages.agent.chatOptions })
        .click()
      await page
        .getByRole('menuitem', { name: enMessages.g.delete, exact: true })
        .click()

      const errorToast = toast.withText(enMessages.agent.deleteFailed)
      await expect(errorToast).toBeVisible()
      await expect(rowTitle).toBeVisible()

      await agentPanel.close()
      await expect(errorToast).toHaveCount(0)
      expect(chatDeleteServer.deleteRequests).toEqual(['th-1'])

      // The panel reopens on the history screen it was closed on.
      await agentPanel.open()
      await expect(rowTitle).toBeVisible()
      await expect(errorToast).toHaveCount(0)
    })
  }
)
