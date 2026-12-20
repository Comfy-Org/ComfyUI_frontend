import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  addNodeBesideAgentPanel,
  agentTest as test,
  sentTurn,
} from '@e2e/tests/agent/agentPanelMocks'

test.describe(
  'Agent tagged node selection payload',
  { tag: ['@cloud', '@canvas', '@node'] },
  () => {
    test.use({ objectInfo: 'server' })

    test('sends the node picked in node selection mode as the turn selection', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const node = await addNodeBesideAgentPanel(comfyPage, 'KSampler')
      const chip = agentPanel.root.getByTestId('node-reference-chip')

      await agentPanel.enterNodeSelectionMode()
      await expect(chip).toHaveCount(0)
      const [{ x, y }, { width, height }] = await Promise.all([
        node.getPosition(),
        node.getSize(),
      ])
      await comfyPage.canvasOps.mouseClickAt({
        x: x + width / 2,
        y: y + height / 2,
      })
      await expect(chip).toBeVisible()
      await expect(chip).toContainText(`#${node.id}`)

      await agentPanel.composer.click()
      await comfyPage.page.keyboard.press('End')
      await comfyPage.page.keyboard.type('what node is selected')
      await agentPanel.sendButton.click()

      await expect.poll(() => postedMessages).toHaveLength(1)
      expect(sentTurn(postedMessages).selection?.node_ids).toEqual([
        String(node.id),
      ])
      expect(JSON.parse(postedMessages[0])).not.toHaveProperty(
        'canvas_selection',
      )
    })

    test('sends a node referenced from the @ mention picker as the turn selection', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const node = await addNodeBesideAgentPanel(comfyPage, 'KSampler')
      const panel = agentPanel.root
      const chip = panel.getByTestId('node-reference-chip')

      await agentPanel.open()
      await expect(chip).toHaveCount(0)
      await agentPanel.composer.fill('@')
      await panel
        .getByRole('menuitem', { name: enMessages.agent.nodes, exact: true })
        .click()
      await panel
        .getByRole('menuitem', { name: 'KSampler', exact: true })
        .click()
      await expect(chip).toBeVisible()
      await expect(chip).toContainText(`#${node.id}`)
      await expect
        .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
        .toEqual([])

      await agentPanel.composer.click()
      await comfyPage.page.keyboard.press('End')
      await comfyPage.page.keyboard.type('what node is referenced')
      await agentPanel.sendButton.click()

      await expect.poll(() => postedMessages).toHaveLength(1)
      expect(sentTurn(postedMessages).selection?.node_ids).toEqual([
        String(node.id),
      ])
      await expect(chip).toHaveCount(0)
    })

    test('sends an ordinary canvas selection as context, not as the turn selection', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const node = await addNodeBesideAgentPanel(comfyPage, 'KSampler')

      await agentPanel.open()
      await node.click('title')
      await expect
        .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
        .toEqual([node.id])
      await expect(
        agentPanel.root.getByTestId('node-reference-chip'),
      ).toHaveCount(0)

      await agentPanel.sendMessage('what node is selected')

      await expect.poll(() => postedMessages).toHaveLength(1)
      expect(sentTurn(postedMessages).selection).toBeUndefined()
      expect(JSON.parse(postedMessages[0])).toMatchObject({
        canvas_selection: { node_ids: [String(node.id)] },
      })
    })
  },
)
