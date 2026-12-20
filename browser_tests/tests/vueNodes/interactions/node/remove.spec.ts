import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.describe(
  'Vue Nodes - Delete Key Interaction',
  { tag: '@vue-nodes' },
  () => {
    test('Can select all and delete Vue nodes with Delete key', async ({
      comfyPage,
    }) => {
      await expect
        .poll(() => comfyPage.vueNodes.getNodeCount())
        .toBeGreaterThan(0)
      const initialNodeCount = await comfyPage.vueNodes.getNodeCount()

      await comfyPage.keyboard.selectAll()

      await expect(comfyPage.vueNodes.emphasizedNodes).toHaveCount(
        initialNodeCount,
      )

      await comfyPage.vueNodes.deleteSelected()

      await expect.poll(() => comfyPage.vueNodes.getNodeCount()).toBe(0)
    })

    test('Can select specific Vue node and delete it', async ({
      comfyPage,
    }) => {
      await expect
        .poll(() => comfyPage.vueNodes.getNodeCount())
        .toBeGreaterThan(0)
      const initialNodeCount = await comfyPage.vueNodes.getNodeCount()

      const nodeIds = await comfyPage.vueNodes.getNodeIds()
      await comfyPage.vueNodes.selectNode(nodeIds[0])

      await expect(comfyPage.vueNodes.emphasizedNodes).toHaveCount(1)

      await comfyPage.vueNodes.deleteSelected()

      await expect
        .poll(() => comfyPage.vueNodes.getNodeCount())
        .toBe(initialNodeCount - 1)
    })

    test('Can select and delete Vue node with Backspace key', async ({
      comfyPage,
    }) => {
      const initialNodeCount = await comfyPage.vueNodes.getNodeCount()

      const nodeIds = await comfyPage.vueNodes.getNodeIds()
      await comfyPage.vueNodes.selectNode(nodeIds[0])

      await comfyPage.vueNodes.deleteSelectedWithBackspace()

      await expect
        .poll(() => comfyPage.vueNodes.getNodeCount())
        .toBe(initialNodeCount - 1)
    })

    test('Delete key does not delete node when typing in Vue node widgets', async ({
      comfyPage,
    }) => {
      const initialNodeCount = await comfyPage.nodeOps.getGraphNodesCount()

      const textWidget = comfyPage.page
        .locator('input[type="text"], textarea')
        .first()

      await textWidget.click()
      await textWidget.fill('test text')

      await textWidget.press('Delete')

      await comfyPage.expectNodeCount(initialNodeCount)
    })

    test('Delete key does not delete node when nothing is selected', async ({
      comfyPage,
    }) => {
      await comfyPage.vueNodes.clearSelection()
      await expect(comfyPage.vueNodes.emphasizedNodes).toHaveCount(0)

      await comfyPage.page.keyboard.press('Delete')

      await expect
        .poll(() => comfyPage.vueNodes.getNodeCount())
        .toBeGreaterThan(0)
    })

    test('Can multi-select with Ctrl+click and delete multiple Vue nodes', async ({
      comfyPage,
    }) => {
      const initialNodeCount = await comfyPage.vueNodes.getNodeCount()

      const nodeIds = await comfyPage.vueNodes.getNodeIds()
      const nodesToSelect = nodeIds.slice(0, 2)
      await comfyPage.vueNodes.selectNodes(nodesToSelect)

      await expect(comfyPage.vueNodes.emphasizedNodes).toHaveCount(
        nodesToSelect.length,
      )

      await comfyPage.vueNodes.deleteSelected()

      await expect
        .poll(() => comfyPage.vueNodes.getNodeCount())
        .toBe(initialNodeCount - nodesToSelect.length)
    })
  },
)
