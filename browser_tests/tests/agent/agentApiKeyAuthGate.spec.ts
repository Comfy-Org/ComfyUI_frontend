import { expect } from '@playwright/test'

import { SignInDialog } from '@e2e/fixtures/components/SignInDialog'
import {
  MALFORMED_API_KEY,
  REVOKED_REPLACEMENT_API_KEY,
  VALID_REPLACEMENT_API_KEY,
  agentApiKeyAuthTest as test,
} from '@e2e/tests/agent/agentApiKeyAuthGateFixture'

test.describe('Agent API-key auth gate', () => {
  test('waits for a pending replacement before sending with its validated credential', async ({
    agentPanel,
    apiKeyGate,
    comfyPage,
  }) => {
    await apiKeyGate.waitUntilReady()
    await agentPanel.open()
    await apiKeyGate.holdReplacement(comfyPage.page, VALID_REPLACEMENT_API_KEY)
    await agentPanel.sendMessage('Build a product photo workflow')
    await expect(agentPanel.sendingSpinner).toBeVisible()

    apiKeyGate.acceptReplacement()

    await expect(agentPanel.sendingSpinner).toHaveCount(0)
    await expect(agentPanel.pendingSendError).toHaveCount(0)
    await expect(
      comfyPage.page.getByRole('button', { name: 'Current user' }),
    ).toBeVisible()
    await agentPanel.sendMessage('Build after validation')
    await expect(agentPanel.stopButton).toBeVisible()
  })

  test('prompts after a revoked replacement and rejects a malformed key', async ({
    agentPanel,
    apiKeyGate,
    comfyPage,
  }) => {
    await apiKeyGate.waitUntilReady()
    await agentPanel.open()
    await apiKeyGate.holdReplacement(
      comfyPage.page,
      REVOKED_REPLACEMENT_API_KEY,
    )
    await agentPanel.sendMessage('Build a product photo workflow')
    await expect(agentPanel.sendingSpinner).toBeVisible()
    apiKeyGate.rejectReplacement()

    await comfyPage.page
      .getByRole('button', { name: 'Agree and continue with sign in' })
      .click()
    const signInDialog = new SignInDialog(comfyPage.page)
    await expect(signInDialog.apiKeyButton).toBeVisible()
    await signInDialog.apiKeyButton.click()
    await signInDialog.apiKeyInput.fill(MALFORMED_API_KEY)
    await signInDialog.root.getByRole('button', { name: 'Save' }).click()

    await expect(signInDialog.apiKeyInput).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    await expect(signInDialog.root).toBeVisible()
  })
})
