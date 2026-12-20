import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import {
  addNodeWithDisplayName,
  routeObjectInfoFromSetupApi,
} from '@e2e/fixtures/utils/objectInfo'

const INJECTED_NODE_TYPE = 'HtmlEscapingProbeNode'
const SEARCH_TERM = 'HtmlEscapingProbe'
const XSS_FLAG = '__nodeSearchXss'
const HTML_PAYLOAD = `${SEARCH_TERM} <img src=x onerror="window.${XSS_FLAG} = true">`

test('Is not vulnerable to xss in the subgraph type', async ({ comfyPage }) => {
  await comfyPage.workflow.loadWorkflow('xss/xss-e1-subgraph-type')
  const node = await comfyPage.nodeOps.getNodeRefById(10)
  await node.click('title', { button: 'right' })
  await comfyPage.contextMenu.clickMenuEntry('Properties Panel')
  await expect(
    comfyPage.page.locator('.litegraph.dialog'),
    'the node properties panel opens',
  ).toBeVisible()
  await expect(comfyPage.page.getByText('XSS E1')).toBeHidden()
})

test(
  'Does not render HTML in node search results',
  { tag: ['@node'] },
  async ({ comfyPage }) => {
    const unrouteObjectInfo = await routeObjectInfoFromSetupApi(
      comfyPage.page,
      (objectInfo) =>
        addNodeWithDisplayName(objectInfo, INJECTED_NODE_TYPE, HTML_PAYLOAD),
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
        await comfyPage.page.evaluate((flag) => flag in window, XSS_FLAG),
      ).toBe(false)
    } finally {
      await unrouteObjectInfo()
    }
  },
)
