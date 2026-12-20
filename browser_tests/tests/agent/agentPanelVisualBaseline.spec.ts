import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

// FRONT-2000: https://linear.app/comfyorg/issue/FRONT-2000
test.describe(
  'Agent panel visual baseline',
  { tag: ['@cloud', '@agent', '@screenshot'] },
  () => {
    test.use({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      locale: 'en-US',
    })

    test('renders the idle panel with an empty composer', async ({
      agentPanel,
    }) => {
      await agentPanel.open()
      await expect(agentPanel.composer).toBeVisible()
      await expect(agentPanel.composer).toBeEmpty()

      await expect(
        agentPanel.root.getByRole('note', { name: 'Free use notice' }),
      ).toBeVisible()
      await expect(agentPanel.root.getByText(/^Hello/)).toBeVisible()
      await expect(
        agentPanel.root.getByRole('button', {
          name: enMessages.agent.suggestedPrompts.treatment.cloud[0],
        }),
      ).toBeVisible()

      await expectElementScreenshot(agentPanel.root, 'agent-panel-idle.png', {
        maxDiffPixels: 100,
      })
    })
  },
)
