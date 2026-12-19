import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

test.describe(
  'Dragging a node from a DOM widget',
  { tag: '@vue-nodes' },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.page.evaluate((id) => {
        const { app } = window
        if (!app) throw new Error('the app is not loaded')
        const node = app.graph.getNodeById(id)
        if (!node) throw new Error('Load Checkpoint (node 4) is missing')
        const handle = document.createElement('div')
        handle.setAttribute('aria-label', 'drag-handle')
        const handleWidget = node.addDOMWidget(
          'drag-handle',
          'preview',
          handle,
          {
            serialize: false,
            getMinHeight() {
              return 60
            }
          }
        )
        handleWidget.onPointerDown = () => true
        const { canvas } = app
        handle.addEventListener('pointerdown', (e) =>
          canvas.processMouseDown(e)
        )
        handle.addEventListener('pointermove', (e) =>
          canvas.processMouseMove(e)
        )
        handle.addEventListener('pointerup', (e) => canvas.processMouseUp(e))

        const textarea = document.createElement('textarea')
        textarea.setAttribute('aria-label', 'notes')
        node.addDOMWidget('notes', 'notes', textarea, {
          serialize: false,
          getMinHeight() {
            return 60
          }
        })
      }, toNodeId('4'))
    })

    test('a DOM widget with onPointerDown that forwards to the canvas drags its node', async ({
      comfyPage
    }) => {
      const ref = await comfyPage.nodeOps.getNodeRefById('4')
      const node = new VueNodeFixture(comfyPage.vueNodes.getNodeLocator('4'))
      const before = await ref.getProperty<[number, number]>('pos')

      await test.step('drag the node by its drag-handle widget', async () => {
        await node.dragHandle(node.widgetRow('drag-handle'), 120, 80)
        await comfyPage.nextFrame()
      })

      const after = await ref.getProperty<[number, number]>('pos')
      const scale = await comfyPage.canvasOps.getScale()
      expect((after[0] - before[0]) * scale).toBeCloseTo(120, -1)
      expect((after[1] - before[1]) * scale).toBeCloseTo(80, -1)
    })

    test('a DOM widget without onPointerDown keeps its drags', async ({
      comfyPage
    }) => {
      const ref = await comfyPage.nodeOps.getNodeRefById('4')
      const node = new VueNodeFixture(comfyPage.vueNodes.getNodeLocator('4'))
      const before = await ref.getPosition()

      await test.step('drag inside the textarea widget', async () => {
        await node.dragHandle(node.widgetRow('notes'), 120, 80)
        await comfyPage.nextFrame()
      })

      expect(await ref.getPosition()).toEqual(before)
    })
  }
)
