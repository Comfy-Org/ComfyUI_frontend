import assert from 'node:assert/strict'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

test.describe(
  'Vue Node resize ratchet on autogrow content growth',
  { tag: ['@vue-nodes', '@canvas', '@node'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
    })

    async function selectFluxModel(
      comfyPage: ComfyPage,
      nodeId: NodeId,
    ): Promise<void> {
      await comfyPage.page.evaluate((id) => {
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found`)
        const modelWidget = node.widgets?.find((w) => w.name === 'model')
        if (!modelWidget) throw new Error('model widget not found')
        modelWidget.value = 'Flux.2 [pro]'
        modelWidget.callback?.(modelWidget.value)
      }, nodeId)
    }

    async function connectNextReferenceImage(
      comfyPage: ComfyPage,
      fluxNodeId: NodeId,
      loadImageNodeId: NodeId,
    ): Promise<void> {
      await comfyPage.page.evaluate(
        ({ fluxNodeId, loadImageNodeId }) => {
          const graph = window.app!.canvas.graph!
          const fluxNode = graph.getNodeById(fluxNodeId)
          const loadImage = graph.getNodeById(loadImageNodeId)
          if (!fluxNode || !loadImage) throw new Error('Node not found')
          const slotIndex = fluxNode.inputs.findIndex(
            (input) =>
              input.name.startsWith('model.images.image_') && !input.link,
          )
          if (slotIndex === -1)
            throw new Error('No empty reference-image slot found')
          loadImage.connect(0, fluxNode, slotIndex)
        },
        { fluxNodeId, loadImageNodeId },
      )
    }

    async function disconnectReferenceImage(
      comfyPage: ComfyPage,
      fluxNodeId: NodeId,
    ): Promise<void> {
      await comfyPage.page.evaluate((id) => {
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found`)
        const slotIndex = node.inputs.findIndex(
          (input) =>
            input.name.startsWith('model.images.image_') && input.link != null,
        )
        if (slotIndex === -1)
          throw new Error('Connected reference-image slot not found')
        node.disconnectInput(slotIndex)
      }, fluxNodeId)
    }

    test('can shrink a node below a stale content height after it grows (PM-1304)', async ({
      comfyPage,
    }) => {
      const flux = await comfyPage.nodeOps.addNode(
        'Flux2ImageNode',
        undefined,
        { x: 500, y: 100 },
      )
      const loadImage = await comfyPage.nodeOps.addNode(
        'LoadImage',
        undefined,
        { x: 50, y: 100 },
      )
      await comfyPage.nextFrame()
      await selectFluxModel(comfyPage, flux.id)
      await comfyPage.nextFrame()

      const node = new VueNodeFixture(
        comfyPage.vueNodes.getNodeLocator(String(flux.id)),
      )
      await expect(node.root).toBeVisible()

      const baseline = (await node.boundingBox())!

      await connectNextReferenceImage(comfyPage, flux.id, loadImage.id)
      await comfyPage.nextFrame()

      const getHeight = async () => (await node.boundingBox())?.height ?? -1
      await expect.poll(getHeight).toBeGreaterThan(baseline.height)
      const grownHeight = await getHeight()

      await disconnectReferenceImage(comfyPage, flux.id)
      await comfyPage.nextFrame()

      const handle = node.getResizeHandle('SE')
      await handle.hover()
      const box = await handle.boundingBox()
      assert(box, 'SE resize handle has no bounding box')
      const page = comfyPage.page
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(
        box.x + box.width / 2,
        box.y + box.height / 2 - (grownHeight - baseline.height + 60),
        { steps: 10 },
      )
      await page.mouse.up()
      await comfyPage.nextFrame()

      await expect.poll(getHeight).toBeLessThanOrEqual(grownHeight - 20)
    })

    test('a tab-visibility cycle does not block shrinking an untouched node (PM-1312)', async ({
      comfyPage,
    }) => {
      const fluxA = await comfyPage.nodeOps.addNode(
        'Flux2ImageNode',
        undefined,
        { x: 500, y: 100 },
      )
      const fluxB = await comfyPage.nodeOps.addNode(
        'Flux2ImageNode',
        undefined,
        { x: 500, y: 700 },
      )
      const loadImageA = await comfyPage.nodeOps.addNode(
        'LoadImage',
        undefined,
        { x: 50, y: 100 },
      )
      await comfyPage.nextFrame()
      await selectFluxModel(comfyPage, fluxA.id)
      await selectFluxModel(comfyPage, fluxB.id)
      await comfyPage.nextFrame()
      await fitToViewInstant(comfyPage)
      await comfyPage.nextFrame()

      const nodeA = new VueNodeFixture(
        comfyPage.vueNodes.getNodeLocator(String(fluxA.id)),
      )
      const nodeB = new VueNodeFixture(
        comfyPage.vueNodes.getNodeLocator(String(fluxB.id)),
      )
      await expect(nodeA.root).toBeVisible()
      await expect(nodeB.root).toBeVisible()

      const getHeightA = async () => (await nodeA.boundingBox())?.height ?? -1
      const getHeightB = async () => (await nodeB.boundingBox())?.height ?? -1
      const baselineB = await getHeightB()

      const resizeBBy = async (deltaY: number) => {
        const handle = nodeB.getResizeHandle('SE')
        await handle.hover()
        const box = await handle.boundingBox()
        if (!box) throw new Error('SE resize handle has no bounding box')
        const page = comfyPage.page
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down()
        await page.mouse.move(
          box.x + box.width / 2,
          box.y + box.height / 2 + deltaY,
          { steps: 10 },
        )
        await page.mouse.up()
        await comfyPage.nextFrame()
      }
      await resizeBBy(40)
      await expect.poll(getHeightB).toBeGreaterThan(baselineB + 20)

      await connectNextReferenceImage(comfyPage, fluxA.id, loadImageA.id)
      await comfyPage.nextFrame()
      await expect.poll(getHeightA).toBeGreaterThan(0)

      await comfyPage.page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'hidden',
        })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await comfyPage.nextFrame()
      await comfyPage.page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'visible',
        })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await comfyPage.nextFrame()
      await comfyPage.idleFrames(3)

      const heightBAfterCycle = await getHeightB()

      await resizeBBy(-20)
      await expect.poll(getHeightB).toBeLessThan(heightBAfterCycle - 5)
    })
  },
)
