import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

test.use({
  initialSettings: { 'Comfy.Canvas.SmartGuides.Enabled': false },
})

test.beforeEach(async ({ comfyPage }) => {
  await comfyPage.page.evaluate((id) => {
    const canvas = window.app?.canvas
    const node = window.app?.graph.getNodeById(id)
    if (!canvas || !node) throw new Error('Load Checkpoint (node 4) is missing')
    const handle = document.createElement('div')
    handle.setAttribute('aria-label', 'drag-handle')
    node.addDOMWidget('drag-handle', 'preview', handle, {
      serialize: false,
      getMinHeight: () => 60,
    }).onPointerDown = () => true
    handle.addEventListener('pointerdown', (e) => canvas.processMouseDown(e))
    handle.addEventListener('pointermove', (e) => canvas.processMouseMove(e))
    handle.addEventListener('pointerup', (e) => canvas.processMouseUp(e))
  }, toNodeId('4'))
})

test(
  'a DOM widget with onPointerDown that forwards to the canvas drags its node',
  {
    tag: '@vue-nodes',
  },
  async ({ comfyPage }) => {
    const ref = await comfyPage.nodeOps.getNodeRefById('4')
    const node = new VueNodeFixture(comfyPage.vueNodes.getNodeLocator('4'))
    const before = await ref.getProperty<[number, number]>('pos')

    await node.dragHandle(node.widgetRow('drag-handle'), 120, -80)
    await comfyPage.nextFrame()

    const after = await ref.getProperty<[number, number]>('pos')
    expect(after[0] - before[0]).toBeCloseTo(120, -1)
    expect(after[1] - before[1]).toBeCloseTo(-80, -1)

    await comfyPage.keyboard.press('Control+Z')
    await expect.poll(() => ref.getProperty('pos')).toEqual(before)
  },
)
