import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

test.use({
  initialSettings: {
    'Comfy.Canvas.SmartGuides.Enabled': false,
    'pysssss.SnapToGrid': true,
    'Comfy.SnapToGrid.GridSize': 50,
  },
})

test.beforeEach(async ({ comfyPage }) => {
  await comfyPage.page.evaluate((id) => {
    const node = window.app?.graph.getNodeById(id)
    if (!node) throw new Error('Load Checkpoint (node 4) is missing')
    const handle = document.createElement('div')
    handle.setAttribute('aria-label', 'drag-handle')
    handle.addEventListener('click', () => (handle.textContent = 'clicked'))
    node.addDOMWidget('drag-handle', 'preview', handle, {
      serialize: false,
      dragHandle: true,
      getMinHeight: () => 60,
    })
  }, toNodeId('4'))
})

test(
  'a drag handle DOM widget moves its node, snaps it on release and still gets its clicks',
  {
    tag: '@vue-nodes',
  },
  async ({ comfyPage }) => {
    const ref = await comfyPage.nodeOps.getNodeRefById('4')
    const node = new VueNodeFixture(comfyPage.vueNodes.getNodeLocator('4'))
    const before = await ref.getProperty<[number, number]>('pos')

    await node.dragHandle(node.widgetRow('drag-handle'), 120, -80)

    const onGrid = (value: number) => Math.round(value / 50) * 50
    await expect
      .poll(async () => [...(await ref.getProperty<[number, number]>('pos'))])
      .toEqual([onGrid(before[0] + 120), onGrid(before[1] - 80)])

    const handle = comfyPage.page.getByLabel('drag-handle', { exact: true })
    await handle.click()
    await expect(handle).toHaveText('clicked')
  },
)
