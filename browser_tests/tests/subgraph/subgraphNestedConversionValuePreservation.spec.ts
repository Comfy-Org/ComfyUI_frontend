import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { getPromotedWidgetNames } from '@e2e/fixtures/utils/promotedWidgets'

test.describe(
  'Subgraph nested-conversion value preservation (BUG-003, #13809)',
  { tag: ['@subgraph', '@widget', '@vue-nodes'] },
  () => {
    const CLIP_TITLE = 'CLIP Text Encode (Prompt)'
    const HOST_TITLE = 'New Subgraph'
    const INTERIOR_VALUE = 'test value'
    const HOST_VALUE = 'test cool value'

    test('Host promoted value survives converting its interior source into a nested subgraph', async ({
      comfyPage,
    }) => {
      const clipId = await comfyPage.vueNodes.getNodeIdByTitle(CLIP_TITLE)
      const interiorTextbox = comfyPage.vueNodes
        .getNodeLocator(clipId)
        .getByRole('textbox', { name: 'text' })
      await interiorTextbox.fill(INTERIOR_VALUE)
      await expect(interiorTextbox).toHaveValue(INTERIOR_VALUE)

      const clipFixture = await comfyPage.vueNodes.getFixtureByTitle(CLIP_TITLE)
      await comfyPage.contextMenu.openForVueNode(clipFixture.header)
      await comfyPage.contextMenu.clickMenuItemExact('Convert to Subgraph')

      const hostId = await comfyPage.vueNodes.getNodeIdByTitle(HOST_TITLE)
      await expect
        .poll(() => getPromotedWidgetNames(comfyPage, hostId))
        .toContain('text')

      const hostTextbox = comfyPage.vueNodes
        .getNodeLocator(hostId)
        .getByRole('textbox', { name: 'text' })
      await hostTextbox.fill(HOST_VALUE)
      await expect(hostTextbox).toHaveValue(HOST_VALUE)

      await comfyPage.vueNodes.enterSubgraph(hostId)
      await expect.poll(() => comfyPage.subgraph.isInSubgraph()).toBe(true)

      const interiorFixture =
        await comfyPage.vueNodes.getFixtureByTitle(CLIP_TITLE)
      await comfyPage.contextMenu.openForVueNode(interiorFixture.header)
      await comfyPage.contextMenu.clickMenuItemExact('Convert to Subgraph')
      await expect(comfyPage.vueNodes.getNodeByTitle(HOST_TITLE)).toBeVisible()

      await comfyPage.subgraph.exitViaBreadcrumb()

      const hostTextboxAfter = comfyPage.vueNodes
        .getNodeLocator(hostId)
        .getByRole('textbox', { name: 'text' })
      await expect(hostTextboxAfter).toHaveValue(HOST_VALUE)
      await expect(hostTextboxAfter).not.toHaveValue(INTERIOR_VALUE)
      await expect
        .poll(() => getPromotedWidgetNames(comfyPage, hostId))
        .toContain('text')
    })
  },
)
