import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'Vue node level of detail',
  { tag: ['@canvas', '@node', '@vue-nodes'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.canvasOps.setScale(1)
    })

    test('draws boxes below the threshold and restores the same nodes above it', async ({
      comfyPage,
    }) => {
      const [nodeId] = await comfyPage.vueNodes.getNodeIds()
      const initialNode = comfyPage.vueNodes.getNodeLocator(nodeId)
      const initialElement = await initialNode.elementHandle()
      const node = await comfyPage.nodeOps.getNodeRefById(nodeId)
      const initialSize = await node.getSize()

      await comfyPage.canvasOps.setScale(0.4)
      const overlay = comfyPage.page.getByTestId('node-box-overlay')
      await expect(overlay).toBeVisible()
      await expect(comfyPage.vueNodes.getNodeLocator(nodeId)).toHaveCount(0)
      await expect
        .poll(() =>
          overlay.evaluate((element: HTMLCanvasElement, id) => {
            const canvas = window.app!.canvas
            const node = canvas.graph!.getNodeById(id)!
            const [x, y] = canvas.ds.convertOffsetToCanvas([
              node.pos[0] + node.size[0] / 2,
              node.pos[1] + node.size[1] / 2,
            ])
            const scale = element.width / element.clientWidth
            return element
              .getContext('2d')!
              .getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1)
              .data[3]
          }, node.id),
        )
        .toBe(255)

      await comfyPage.canvasOps.setScale(1)
      await expect(comfyPage.page.getByTestId('node-box-overlay')).toHaveCount(
        0,
      )
      const restoredNode = comfyPage.vueNodes.getNodeLocator(nodeId)
      await expect(restoredNode).toBeVisible()
      const restoredElement = await restoredNode.elementHandle()
      expect(
        await initialElement.evaluate(
          (element, candidate) => element === candidate,
          restoredElement,
        ),
        'leaving LOD reattaches the cached node instead of remounting it',
      ).toBe(true)
      await expect.poll(() => node.getSize()).toEqual(initialSize)
    })

    test('moves a dragged node box below the threshold', async ({
      comfyPage,
    }) => {
      const [nodeId] = await comfyPage.vueNodes.getNodeIds()
      const node = await comfyPage.nodeOps.getNodeRefById(nodeId)
      await comfyPage.canvasOps.setScale(0.4)
      const overlay = comfyPage.page.getByTestId('node-box-overlay')
      await expect(overlay).toBeVisible()

      const boxAlphaAt = (point: { x: number; y: number }) =>
        overlay.evaluate((element: HTMLCanvasElement, { x, y }) => {
          const scale = element.width / element.clientWidth
          return element
            .getContext('2d')!
            .getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1)
            .data[3]
        }, point)

      const { grip, empty } = await comfyPage.page.evaluate((id) => {
        const canvas = window.app!.canvas
        const node = canvas.graph!.getNodeById(id)!
        const toScreen = (x: number, y: number) => {
          const [screenX, screenY] = canvas.ds.convertOffsetToCanvas([x, y])
          return { x: screenX, y: screenY }
        }
        const lowestEdge = Math.max(
          ...canvas.graph!.nodes.map((other) => other.pos[1] + other.size[1]),
        )
        return {
          grip: toScreen(node.pos[0] + node.size[0] / 2, node.pos[1] + 10),
          empty: toScreen(
            node.pos[0] + node.size[0] / 2,
            lowestEdge + node.size[1],
          ),
        }
      }, node.id)
      await expect.poll(() => boxAlphaAt(grip)).toBe(255)
      await expect.poll(() => boxAlphaAt(empty)).toBe(0)

      const gripOnPage = await comfyPage.canvasOps.toAbsolute(grip)
      const emptyOnPage = await comfyPage.canvasOps.toAbsolute(empty)
      const { mouse } = comfyPage.page
      await mouse.move(gripOnPage.x, gripOnPage.y)
      await mouse.down()
      await mouse.move(emptyOnPage.x, emptyOnPage.y, { steps: 10 })
      await mouse.up()

      await expect.poll(() => boxAlphaAt(empty)).toBe(255)
      await expect.poll(() => boxAlphaAt(grip)).toBe(0)
    })

    test('keeps the focused node mounted below the threshold', async ({
      comfyPage,
    }) => {
      const [focusedId, otherNodeId] = await comfyPage.vueNodes.getNodeIds()
      const focusedNode = comfyPage.vueNodes.getNodeLocator(focusedId)
      const focusedElement = await focusedNode.elementHandle()
      await focusedNode.focus()

      await comfyPage.canvasOps.setScale(0.4)
      await expect(comfyPage.page.getByTestId('node-box-overlay')).toBeVisible()
      await expect(comfyPage.vueNodes.getNodeLocator(otherNodeId)).toHaveCount(
        0,
      )
      await expect
        .poll(() =>
          focusedElement.evaluate((element) =>
            element.contains(document.activeElement),
          ),
        )
        .toBe(true)
    })

    test('paints a kept node above the box of a node overlapping it', async ({
      comfyPage,
    }) => {
      const [keptId, overlappingId] = await comfyPage.vueNodes.getNodeIds()
      const keptNode = await comfyPage.nodeOps.getNodeRefById(keptId)
      const overlappingNode =
        await comfyPage.nodeOps.getNodeRefById(overlappingId)
      const keptCenter = async () => {
        const { x, y, width, height } = await keptNode.getClientBounding()
        return { x: x + width / 2, y: y + height / 2 }
      }
      const target = await keptCenter()
      const title = await comfyPage.canvasOps.toAbsolute(
        await overlappingNode.getTitlePosition(),
      )
      await overlappingNode.dragBy({
        x: target.x - title.x,
        y: target.y - title.y,
      })
      await comfyPage.vueNodes.getNodeLocator(keptId).focus()

      await comfyPage.canvasOps.setScale(0.4)
      const overlay = comfyPage.page.getByTestId('node-box-overlay')
      await expect(overlay).toBeVisible()
      await expect(
        comfyPage.vueNodes.getNodeLocator(overlappingId),
      ).toHaveCount(0)
      const center = await keptCenter()
      await expect
        .poll(() =>
          overlay.evaluate((element: HTMLCanvasElement, { x, y }) => {
            const { left, top } = element.getBoundingClientRect()
            const scale = element.width / element.clientWidth
            return element
              .getContext('2d')!
              .getImageData(
                Math.round((x - left) * scale),
                Math.round((y - top) * scale),
                1,
                1,
              ).data[3]
          }, center),
        )
        .toBe(255)
      const topmostNodeId = await overlay.evaluate(
        (element: HTMLCanvasElement, { x, y }) => {
          element.style.pointerEvents = 'auto'
          const hit = document.elementFromPoint(x, y)
          element.style.pointerEvents = ''
          return hit?.closest('[data-node-id]')?.getAttribute('data-node-id')
        },
        center,
      )
      expect(topmostNodeId).toBe(keptId)
    })

    test('stacks overlapping boxes in z-index order', async ({ comfyPage }) => {
      const [raisedNode] =
        await comfyPage.nodeOps.getNodeRefsByType('EmptyLatentImage')
      const [coveringNode] =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      const raisedId = String(raisedNode.id)
      const { x, y, width, height } = await raisedNode.getClientBounding()
      const title = await comfyPage.canvasOps.toAbsolute(
        await coveringNode.getTitlePosition(),
      )
      await coveringNode.dragBy({
        x: x + width / 2 - title.x,
        y: y + height / 2 - title.y,
      })
      await comfyPage.page.evaluate(
        ([raised, covering]) => {
          const graph = window.app!.canvas.graph!
          graph.getNodeById(raised)!.bgcolor = '#ff0000'
          graph.getNodeById(covering)!.bgcolor = '#0000ff'
        },
        [raisedNode.id, coveringNode.id],
      )
      await comfyPage.vueNodes.selectNode(raisedId)
      await comfyPage.page.evaluate(() => {
        const focused = document.activeElement
        if (focused instanceof HTMLElement) focused.blur()
      })

      await comfyPage.canvasOps.setScale(0.4)
      const overlay = comfyPage.page.getByTestId('node-box-overlay')
      await expect(overlay).toBeVisible()
      await expect(comfyPage.vueNodes.getNodeLocator(raisedId)).toHaveCount(0)
      await expect
        .poll(() =>
          overlay.evaluate(
            (element: HTMLCanvasElement, [raised, covering]) => {
              const canvas = window.app!.canvas
              const [ax, ay, aw, ah] = canvas
                .graph!.getNodeById(raised)!
                .getBounding()
              const [bx, by, bw, bh] = canvas
                .graph!.getNodeById(covering)!
                .getBounding()
              const [left, top] = canvas.ds.convertOffsetToCanvas([
                Math.max(ax, bx),
                Math.max(ay, by),
              ])
              const [right, bottom] = canvas.ds.convertOffsetToCanvas([
                Math.min(ax + aw, bx + bw),
                Math.min(ay + ah, by + bh),
              ])
              const scale = element.width / element.clientWidth
              const { data } = element
                .getContext('2d')!
                .getImageData(
                  Math.ceil(left * scale) + 2,
                  Math.ceil(top * scale) + 2,
                  Math.floor((right - left) * scale) - 4,
                  Math.floor((bottom - top) * scale) - 4,
                )
              const visible = new Set<string>()
              for (let i = 0; i < data.length; i += 4) {
                if (data[i] > 200 && data[i + 2] < 50) visible.add('raised')
                if (data[i + 2] > 200 && data[i] < 50) visible.add('covering')
              }
              return [...visible].sort().join(',')
            },
            [raisedNode.id, coveringNode.id],
          ),
        )
        .toBe('raised')
    })
  },
)
