import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'

test('MatchType updates output color @vue-nodes', async ({ comfyPage }) => {
  await comfyPage.menu.topbar.newWorkflowButton.click()
  await comfyPage.nextFrame()

  await comfyPage.searchBoxV2.addNode('Load Image')
  const loadImage = await comfyPage.vueNodes.getFixtureByTitle('Load Image')
  await comfyPage.searchBoxV2.addNode('Switch', {
    position: { x: 600, y: 200 }
  })
  const switchNode = await comfyPage.vueNodes.getFixtureByTitle('switch')

  await loadImage.getSlot('MASK').dragTo(switchNode.getSlot('on_false'))
  const slotEl = switchNode.getSlot('output').locator('.slot-dot')
  await expect.poll(() => slotEl.getAttribute('style')).toContain('MASK')
})

test('draws an ARROW slot as a right-pointing triangle @vue-nodes', async ({
  comfyPage
}) => {
  await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
  await comfyPage.page.evaluate(
    ([nodeId, shape]) => {
      window.app!.graph.getNodeById(nodeId)!.addOutput('arrow', 'LATENT', {
        shape
      })
    },
    [toNodeId(3), RenderShape.ARROW] as const
  )
  await comfyPage.nextFrame()
  const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
  const arrow = ksampler.getSlot('arrow').getByTestId('slot-arrow')

  await expect
    .poll(() =>
      arrow.evaluate((polygon: SVGPolygonElement) => {
        const box = polygon.getBoundingClientRect()
        const toScreen = polygon.getScreenCTM()
        if (!toScreen) return null
        return Array.from(polygon.points, (point) => {
          const { x, y } = point.matrixTransform(toScreen)
          const left = Math.round(((x - box.left) / box.width) * 100)
          const top = Math.round(((y - box.top) / box.height) * 100)
          return `${left},${top}`
        }).sort()
      })
    )
    .toEqual(['0,0', '0,100', '100,50'])
})
