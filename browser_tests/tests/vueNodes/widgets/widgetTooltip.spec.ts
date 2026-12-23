import {
  comfyExpect as expect,
  comfyPageFixture,
} from '@e2e/fixtures/ComfyPage'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import {
  routeObjectInfoFromSetupApi,
  setStringInputTooltip,
} from '@e2e/fixtures/utils/objectInfo'

const TOOLTIP_MAX_W_96_PX = 384
const label = 'Detection prompt for the segmentation model.'
const longValue =
  'a very long default detection value that keeps going and going and going ' +
  'so it has to wrap across several lines while remaining readable inside the ' +
  'bounded tooltip surface'
const tooltipContent = `${label}\n\n${longValue}`

const test = comfyPageFixture.extend({
  page: async ({ page }, use) => {
    const unrouteObjectInfo = await routeObjectInfoFromSetupApi(
      page,
      (objectInfo) =>
        setStringInputTooltip(
          objectInfo,
          'DevToolsNodeWithStringInput',
          'string_input',
          tooltipContent,
        ),
    )

    try {
      await use(page)
    } finally {
      await unrouteObjectInfo()
    }
  },
})

test.describe('Vue Node Widget Tooltip', { tag: '@vue-nodes' }, () => {
  test.use({
    initialSettings: {
      'Comfy.EnableTooltips': true,
    },
  })

  test('renders a long widget tooltip with label and value on separate lines within bounds', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('inputs/string_input')
    const [node] = await comfyPage.nodeOps.getNodeRefsByType(
      'DevToolsNodeWithStringInput',
    )
    await node.centerOnNode()

    const widget = comfyPage.vueNodes
      .getWidgetByName('Node With String Input', 'string_input')
      .first()
    await widget.hover()

    const tooltipText = new Tooltip(comfyPage.page).open
    await expect(tooltipText).toBeVisible()

    const renderedText = await tooltipText.evaluate(
      (el) => (el as HTMLElement).innerText,
    )
    const [labelLine, separatorLine, ...valueLines] = renderedText.split('\n')
    expect(labelLine.trim()).toBe(label)
    expect(separatorLine.trim()).toBe('')
    expect(valueLines.join('\n').trim()).toBe(longValue)

    const width = await tooltipText.evaluate(
      (el) => (el as HTMLElement).getBoundingClientRect().width,
    )
    expect(width).toBeLessThanOrEqual(TOOLTIP_MAX_W_96_PX)
  })
})
