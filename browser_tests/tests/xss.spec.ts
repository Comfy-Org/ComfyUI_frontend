import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'
import {
  addNodeWithDisplayName,
  routeObjectInfoFromSetupApi
} from '@e2e/fixtures/utils/objectInfo'

const INJECTED_NODE_TYPE = 'HtmlEscapingProbeNode'
const SEARCH_TERM = 'HtmlEscapingProbe'
const XSS_FLAG = '__nodeSearchXss'
const HTML_PAYLOAD = `${SEARCH_TERM} <img src=x onerror="window.${XSS_FLAG} = true">`

test('Is not vulnerable to xss', async ({ comfyPage }) => {
  await test.step('in subgraph type', async () => {
    await comfyPage.workflow.loadWorkflow('xss/xss-e1-subgraph-type')
    const node = await comfyPage.nodeOps.getNodeRefById(10)
    await node.click('title', { button: 'right' })
    await comfyPage.contextMenu.clickLitegraphMenuItem('Properties Panel')
    await comfyPage.nextFrame()
    await expect(comfyPage.page.getByText('XSS E1')).toBeHidden()
  })

  await test.step('in property key', async () => {
    await comfyPage.workflow.loadWorkflow('xss/xss-e2-property-key')
    const node = await comfyPage.nodeOps.getNodeRefById(1)
    await node.click('title', { button: 'right' })
    await comfyPage.contextMenu.menuItems
      .getByText('Properties', { exact: true })
      .click()
    await comfyPage.contextMenu.clickLitegraphMenuItem('anything')
    await comfyPage.nextFrame()
    await expect(comfyPage.page.getByText('XSS E2')).toBeHidden()
  })
})

test(
  'Does not render HTML in node search results',
  { tag: ['@node'] },
  async ({ comfyPage }) => {
    const unrouteObjectInfo = await routeObjectInfoFromSetupApi(
      comfyPage.page,
      (objectInfo) =>
        addNodeWithDisplayName(objectInfo, INJECTED_NODE_TYPE, HTML_PAYLOAD)
    )

    try {
      await comfyPage.workflow.reloadAndWaitForApp()

      await comfyPage.searchBoxV2.open()
      await comfyPage.searchBoxV2.input.fill(SEARCH_TERM)

      const result = comfyPage.searchBoxV2.results
        .filter({ hasText: SEARCH_TERM })
        .first()
      await expect(result).toBeVisible()

      await expect(result).toContainText(HTML_PAYLOAD)
      await expect(result.locator('img')).toHaveCount(0)

      expect(
        await comfyPage.page.evaluate((flag) => flag in window, XSS_FLAG)
      ).toBe(false)
    } finally {
      await unrouteObjectInfo()
    }
  }
)
