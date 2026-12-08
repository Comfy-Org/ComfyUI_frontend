import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'Dragging a node from a DOM widget',
  { tag: '@vue-nodes' },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.page.evaluate(() => {
        const node = window.app!.graph.nodes.find(
          ({ type }) => type === 'CheckpointLoaderSimple'
        )
        if (!node) throw new Error('Load Checkpoint is missing')
        const handle = document.createElement('div')
        handle.setAttribute('aria-label', 'drag-handle')
        const handleWidget = node.addDOMWidget(
          'drag-handle',
          'preview',
          handle,
          {
            serialize: false,
            getMinHeight: () => 60
          }
        )
        handleWidget.onPointerDown = () => true
        const { canvas } = window.app!
        handle.addEventListener('pointerdown', (e) =>
          canvas.processMouseDown(e)
        )
        handle.addEventListener('pointerup', (e) => canvas.processMouseUp(e))

        const textarea = document.createElement('textarea')
        textarea.setAttribute('aria-label', 'notes')
        node.addDOMWidget('notes', 'notes', textarea, {
          serialize: false,
          getMinHeight: () => 60
        })
      })
    })

    async function dragNodeFromWidget(comfyPage: ComfyPage, widget: string) {
      const node = await comfyPage.vueNodes.getFixtureByTitle('Load Checkpoint')
      const ref = await comfyPage.nodeOps.getNodeRefById('4')
      const before = await ref.getProperty<[number, number]>('pos')
      const box = await node.widgetRow(widget).boundingBox()
      if (!box) throw new Error(`${widget} row has no box`)
      const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 }

      await comfyPage.canvasOps.dragAndDrop(start, {
        x: start.x + 120,
        y: start.y + 80
      })

      const after = await ref.getProperty<[number, number]>('pos')
      const scale = await comfyPage.canvasOps.getScale()
      return [(after[0] - before[0]) * scale, (after[1] - before[1]) * scale]
    }

    test('a DOM widget with onPointerDown that forwards to the canvas drags its node', async ({
      comfyPage
    }) => {
      const [dx, dy] = await dragNodeFromWidget(comfyPage, 'drag-handle')

      expect(dx).toBeCloseTo(120, -1)
      expect(dy).toBeCloseTo(80, -1)
    })

    test('a DOM widget without onPointerDown keeps its drags', async ({
      comfyPage
    }) => {
      expect(await dragNodeFromWidget(comfyPage, 'notes')).toEqual([0, 0])
    })
  }
)
