import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

test.describe(
  'Agent composer placeholder reset (PM-1331)',
  { tag: '@cloud' },
  () => {
    test.use({ objectInfo: 'server' })

    test('restores the placeholder after removing the only node reference from an empty composer', async ({
      agentPanel,
      comfyPage,
    }) => {
      await comfyPage.nodeOps.clearGraph()
      const node = await comfyPage.nodeOps.addNode('KSampler', undefined, {
        x: 400,
        y: 300,
      })
      await comfyPage.nextFrame()

      await agentPanel.open()
      const panel = agentPanel.root
      const placeholder = panel.getByText(enMessages.agent.placeholder, {
        exact: true,
      })
      await expect(placeholder).toBeVisible()

      await panel
        .getByRole('button', { name: enMessages.agent.addToPrompt })
        .click()
      await comfyPage.page
        .getByRole('menuitem', { name: enMessages.agent.nodes })
        .click()
      await expect(
        comfyPage.page.getByTestId('node-selection-mode-banner'),
      ).toBeVisible()
      await comfyPage.canvasOps.waitForViewToSettle()

      const [{ x, y }, { width, height }] = await Promise.all([
        node.getPosition(),
        node.getSize(),
      ])
      await comfyPage.canvasOps.mouseClickAt({
        x: x + width / 2,
        y: y + height / 2,
      })

      const removeButton = panel.getByRole('button', {
        name: `Remove KSampler #${node.id} reference`,
      })
      await expect(placeholder).toBeHidden()

      await panel.getByTestId('node-reference-chip').hover()
      await expect(removeButton).toBeVisible()
      await removeButton.click()
      await expect(removeButton).toHaveCount(0)

      await comfyPage.page.screenshot({
        path: test
          .info()
          .outputPath(
            'pm-1331-composer-placeholder-missing-after-chip-removal.png',
          ),
      })

      await expect(
        placeholder,
        'the padding space inserted with the reference must not leave the draft invisibly non-empty',
      ).toBeVisible()
    })
  },
)
