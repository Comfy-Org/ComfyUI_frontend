import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  PACK_RENDERERS,
  PACK_TAGS,
  addPackNode,
  keepMixlabOffNodeDrawHooks,
  showEmptyGraphAtZoomOne
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { expectOverlayInsideNodeAndFollowingPan } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.mixlab'

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `comfyui-mixlab-nodes compatibility nodes on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await keepMixlabOffNodeDrawHooks(comfyPage)
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Grid Input (Compat) buttons sit inside the node and follow a pan', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          'GridInput (Compat)',
          [150, 150],
          [420, 360]
        )
        await expectOverlayInsideNodeAndFollowingPan(
          comfyPage,
          id,
          comfyPage.page.getByRole('button', { name: 'Add Box' })
        )
      })

      test('Grid Input (Compat) closes its box picker when the node is removed', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          'GridInput (Compat)',
          [150, 150],
          [420, 360]
        )
        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          node.widgets!.find((widget) => widget.name === 'grids')!.value =
            JSON.stringify({
              width: 512,
              height: 512,
              grids: [{ label: 'background', grid: [12, 12, 488, 488] }]
            })
        }, id)
        await comfyPage.page.getByRole('button', { name: 'Set Box' }).click()
        const picker = comfyPage.page.locator('#ml_overlay')
        await expect(picker).toBeVisible()

        await comfyPage.page.evaluate((nodeId) => {
          const graph = window.app!.graph
          graph.remove(graph.getNodeById(nodeId)!)
        }, id)

        await expect(picker).toHaveCount(0)
      })

      test('SVG Image (Compat) upload field sits inside the node and follows a pan', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          'SvgImage (Compat)',
          [150, 150],
          [420, 360]
        )
        await expectOverlayInsideNodeAndFollowingPan(
          comfyPage,
          id,
          comfyPage.page.locator('input[type="file"].Svg')
        )
      })

      test('SVG Image (Compat) shows its uploaded SVG again after the workflow reloads', async ({
        comfyPage
      }) => {
        await addPackNode(
          comfyPage,
          'SvgImage (Compat)',
          [150, 150],
          [420, 360]
        )
        const showsSvg = () =>
          comfyPage.page.evaluate(() =>
            window.app!.graph.nodes.some((node) =>
              (
                node.widgets?.find(
                  (widget) => widget.name === 'upload-preview'
                ) as { element?: HTMLElement } | undefined
              )?.element?.querySelector('.preview svg')
            )
          )
        await comfyPage.page.locator('input[type="file"].Svg').setInputFiles({
          name: 'dot.svg',
          mimeType: 'image/svg+xml',
          buffer: Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="4"/></svg>'
          )
        })
        await expect.poll(showsSvg).toBe(true)

        await comfyPage.workflow.loadGraphData(
          await comfyPage.workflow.getExportedWorkflow()
        )

        await expect.poll(showsSvg).toBe(true)
      })
    }
  )
}
