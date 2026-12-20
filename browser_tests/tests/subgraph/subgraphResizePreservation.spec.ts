import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

async function fitViewToNodes(comfyPage: ComfyPage): Promise<void> {
  await comfyPage.page.evaluate(() => {
    const canvas = window.app!.canvas
    const nodes = canvas.graph?.nodes ?? []
    if (nodes.length === 0) return

    const margin = 100
    const left = Math.min(...nodes.map((node) => node.pos[0]))
    const top = Math.min(...nodes.map((node) => node.pos[1]))

    canvas.ds.scale = 1
    canvas.ds.offset = [margin - left, margin - top]
    canvas.setDirty(true, true)
  })
  await comfyPage.nextFrame()
}

test.describe(
  'Subgraph node resize preservation (FE-853)',
  { tag: ['@subgraph', '@widget', '@vue-nodes'] },
  () => {
    test('Promoting a widget preserves a user-resized subgraph node', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
      await fitViewToNodes(comfyPage)

      const subgraphNode =
        await comfyPage.vueNodes.getFixtureByTitle('New Subgraph')
      await subgraphNode.resizeFromCorner('SE', 250, 200)
      await comfyPage.nextFrame()
      const resizedBox = (await subgraphNode.boundingBox())!

      const ksampler = comfyPage.vueNodes.getNodeLocator('1')
      await comfyPage.vueNodes.enterSubgraph('2')
      await comfyPage.subgraph.promoteWidget(ksampler, 'steps')
      await comfyPage.subgraph.exitViaBreadcrumb()

      const box = await subgraphNode.boundingBox()
      expect(box?.width).toBeCloseTo(resizedBox.width, 0)
      expect(box?.height).toBeGreaterThanOrEqual(resizedBox.height - 1)
    })

    test('Un-promoting a widget preserves a user-resized subgraph node', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
      await fitViewToNodes(comfyPage)

      const subgraphNode =
        await comfyPage.vueNodes.getFixtureByTitle('New Subgraph')
      const ksampler = comfyPage.vueNodes.getNodeLocator('1')
      await comfyPage.vueNodes.enterSubgraph('2')
      await comfyPage.subgraph.promoteWidget(ksampler, 'steps')
      await comfyPage.subgraph.exitViaBreadcrumb()

      await subgraphNode.resizeFromCorner('SE', 250, 200)
      await comfyPage.nextFrame()
      const resizedBox = (await subgraphNode.boundingBox())!

      await comfyPage.vueNodes.enterSubgraph('2')
      await comfyPage.subgraph.removeSlot('input', 'steps')
      await comfyPage.subgraph.exitViaBreadcrumb()

      const box = await subgraphNode.boundingBox()
      expect(box?.width).toBeCloseTo(resizedBox.width, 0)
      expect(box?.height).toBeCloseTo(resizedBox.height, 0)
    })

    test('Opening the properties panel does not shrink a user-resized subgraph node', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
      await fitViewToNodes(comfyPage)

      const subgraphNode =
        await comfyPage.vueNodes.getFixtureByTitle('New Subgraph')
      await subgraphNode.resizeFromCorner('SE', 250, 200)
      await comfyPage.nextFrame()
      const resizedBox = (await subgraphNode.boundingBox())!

      await subgraphNode.select()
      await comfyPage.actionbar.propertiesButton.click()
      await expect(comfyPage.menu.propertiesPanel.root).toBeVisible()

      const box = await subgraphNode.boundingBox()
      expect(box?.width).toBeCloseTo(resizedBox.width, 0)
      expect(box?.height).toBeCloseTo(resizedBox.height, 0)
    })

    test('Promoting and demoting multiple widgets in sequence preserves the resized size', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
      await fitViewToNodes(comfyPage)

      const subgraphNode =
        await comfyPage.vueNodes.getFixtureByTitle('New Subgraph')
      await subgraphNode.resizeFromCorner('SE', 300, 250)
      await comfyPage.nextFrame()
      const resizedBox = (await subgraphNode.boundingBox())!
      const ksampler = comfyPage.vueNodes.getNodeLocator('1')

      await comfyPage.vueNodes.enterSubgraph('2')
      await comfyPage.subgraph.promoteWidget(ksampler, 'steps')
      await comfyPage.subgraph.promoteWidget(ksampler, 'cfg')
      await comfyPage.subgraph.exitViaBreadcrumb()

      await expect
        .poll(async () => (await subgraphNode.boundingBox())?.width)
        .toBeCloseTo(resizedBox.width, 0)

      await comfyPage.vueNodes.enterSubgraph('2')
      await comfyPage.subgraph.removeSlot('input', 'steps')
      await comfyPage.subgraph.exitViaBreadcrumb()
      await comfyPage.vueNodes.enterSubgraph('2')
      await comfyPage.subgraph.removeSlot('input', 'cfg')
      await comfyPage.subgraph.exitViaBreadcrumb()

      const box = await subgraphNode.boundingBox()
      expect(box?.width).toBeCloseTo(resizedBox.width, 0)
      expect(box?.height).toBeCloseTo(resizedBox.height, 0)
    })

    test('Manually resizing still works normally after a promotion', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
      await fitViewToNodes(comfyPage)

      const subgraphNode =
        await comfyPage.vueNodes.getFixtureByTitle('New Subgraph')
      const ksampler = comfyPage.vueNodes.getNodeLocator('1')
      await comfyPage.vueNodes.enterSubgraph('2')
      await comfyPage.subgraph.promoteWidget(ksampler, 'steps')
      await comfyPage.subgraph.exitViaBreadcrumb()

      const boxBeforeResize = (await subgraphNode.boundingBox())!
      await subgraphNode.resizeFromCorner('SE', 200, 150)
      await comfyPage.nextFrame()

      const box = await subgraphNode.boundingBox()
      expect(box?.width).toBeGreaterThan(boxBeforeResize.width)
      expect(box?.height).toBeGreaterThan(boxBeforeResize.height)
    })
  },
)

test.describe(
  'Subgraph node resize preservation — nested subgraphs (FE-853)',
  { tag: ['@subgraph', '@widget', '@vue-nodes'] },
  () => {
    test('Demoting a nested promotion does not shrink a user-resized outer host', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-nested-promotion',
      )
      await fitViewToNodes(comfyPage)

      const [outerHost] = await comfyPage.nodeOps.getNodeRefsByTitle('Sub 0')
      expect(outerHost).toBeDefined()

      const nodePos = await outerHost.getPosition()
      const nodeSize = await outerHost.getSize()
      const scaleKeepingEnterButtonInViewport = 1.4
      await comfyPage.nodeOps.resizeNode(
        nodePos,
        nodeSize,
        scaleKeepingEnterButtonInViewport,
        scaleKeepingEnterButtonInViewport,
      )
      const resizedSize = await outerHost.getSize()
      expect(resizedSize.width).toBeGreaterThan(nodeSize.width)
      expect(resizedSize.height).toBeGreaterThan(nodeSize.height)

      await test.step('demote the nested value_1 promotion from its own node, since the panel toggle is disabled for nested promotions', async () => {
        await comfyPage.vueNodes.enterSubgraph(String(outerHost.id))
        const sub1Instance = comfyPage.vueNodes.getNodeLocator('6')
        await comfyPage.subgraph.unpromoteWidget(sub1Instance, 'value_1')
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      await expect
        .poll(async () => (await outerHost.getSize()).width)
        .toBeCloseTo(resizedSize.width, 0)
      const finalSize = await outerHost.getSize()
      expect(finalSize.height).toBeCloseTo(resizedSize.height, 0)
    })
  },
)
