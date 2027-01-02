import assert from 'node:assert/strict'

import {
  hasNorthEdge,
  hasWestEdge,
} from '@comfyorg/graph-model/arrange/cornerResize'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

import { RESIZE_HANDLES } from '@/renderer/extensions/vueNodes/interactions/resize/resizeHandleConfig'

test.describe(
  'Vue Node Resizing',
  { tag: ['@vue-nodes', '@canvas', '@node'] },
  () => {
    test.use({ initialSettings: { 'Comfy.Minimap.Visible': false } })

    test('collapse button clicks collapse, while drags resize without collapsing', async ({
      comfyPage,
    }) => {
      const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')

      await test.step('Click to collapse and expand', async () => {
        await node.toggleCollapse()
        await expect(node.body).toBeHidden()
        await node.toggleCollapse()
        await expect(node.body).toBeVisible()
      })

      await test.step('Drag the same button to resize northwest', async () => {
        const before = await node.boundingBox()
        expect(before).not.toBeNull()
        if (!before) throw new Error('Node must be visible')
        await node.dragHandle(node.collapseButton, -43, -29)
        await comfyPage.nextFrame()

        await expect(node.body).toBeVisible()
        await expect
          .poll(async () => (await node.boundingBox())?.width ?? 0)
          .toBeGreaterThan(before.width + 30)
        await expect
          .poll(async () => (await node.boundingBox())?.y ?? 0)
          .toBeLessThan(before.y - 20)
      })

      await test.step('Keyboard activation and subsequent clicks still work', async () => {
        await comfyPage.keyboard.press('Enter', node.collapseButton)
        await expect(node.body).toBeHidden()
        await comfyPage.keyboard.press('Space', node.collapseButton)
        await expect(node.body).toBeVisible()
        await node.toggleCollapse()
        await expect(node.body).toBeHidden()
        await node.toggleCollapse()
        await expect(node.body).toBeVisible()
      })
    })

    test('reveals the resize handles while the node is hovered', async ({
      comfyPage,
    }) => {
      const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      const glyph = node.getResizeHandle('SE').locator('svg')
      await comfyPage.page.mouse.move(0, 0)
      await expect(glyph).toHaveCSS('stroke-opacity', '0')

      await node.header.hover()
      await expect(glyph).toHaveCSS('stroke-opacity', '1')
    })

    test('Resizing', async ({ comfyPage }) => {
      const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      const box = (await node.boundingBox())!
      const getX = async () => (await node.boundingBox())?.x ?? -1
      const getY = async () => (await node.boundingBox())?.y ?? -1
      const getRight = async () => {
        const bounds = await node.boundingBox()
        return bounds ? bounds.x + bounds.width : -1
      }
      const getBottom = async () => {
        const bounds = await node.boundingBox()
        return bounds ? bounds.y + bounds.height : -1
      }
      const getWidth = async () => (await node.boundingBox())?.width ?? -1
      const getHeight = async () => (await node.boundingBox())?.height ?? -1

      const cornerCases = RESIZE_HANDLES.map((h) => ({
        corner: h.corner,
        dragX: hasWestEdge(h.corner) ? -50 : 50,
        dragY: hasNorthEdge(h.corner) ? -40 : 40,
      }))

      for (const { corner, dragX, dragY } of cornerCases) {
        await test.step(`Grow from ${corner}`, async () => {
          const getAnchorX = hasWestEdge(corner) ? getRight : getX
          const getAnchorY = hasNorthEdge(corner) ? getBottom : getY
          const initialAnchorX = await getAnchorX()
          const initialAnchorY = await getAnchorY()

          await node.resizeFromCorner(corner, dragX, dragY)

          await expect.poll(getAnchorX).toBeCloseTo(initialAnchorX, 0)
          await expect.poll(getAnchorY).toBeCloseTo(initialAnchorY, 0)

          await expect.poll(getWidth).toBeGreaterThan(box.width)
          await expect.poll(getHeight).toBeGreaterThan(box.height)

          if (hasWestEdge(corner)) {
            await expect.poll(getX).toBeLessThan(box.x)
          } else {
            await expect.poll(getX).toBeCloseTo(box.x, 0)
          }

          if (hasNorthEdge(corner)) {
            await expect.poll(getY).toBeLessThan(box.y)
          } else {
            await expect.poll(getY).toBeCloseTo(box.y, 0)
          }

          await comfyPage.keyboard.undo()
          await expect(node.root).toHaveBounds(box)
        })
      }
    })

    test('should keep a resized width across a save and reload', async ({
      comfyPage,
    }) => {
      test.slow()

      const measureWidth = async (title: string) => {
        const node = await comfyPage.vueNodes.getFixtureByTitle(title)
        await expect(node.root).toBeVisible()
        const box = await node.boundingBox()
        expect(box, `Measure node "${title}"`).not.toBeNull()
        return box?.width ?? 0
      }

      const { beforeResize, referenceWidth, resizedWidth } =
        await test.step('Resize the node', async () => {
          const initialWidth = await measureWidth('KSampler')
          const referenceWidth = await measureWidth('Save Image')
          const vueNode = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
          const beforeResize = Date.now()

          await vueNode.resizeFromCorner('SE', 120, 0)
          await comfyPage.nextFrame()

          const resizedWidth = await measureWidth('KSampler')
          expect(resizedWidth).toBeGreaterThan(initialWidth + 100)
          return { beforeResize, referenceWidth, resizedWidth }
        })

      await test.step('Save and reload the workflow', async () => {
        await comfyPage.workflow.waitForDraftIndexUpdatedSince(beforeResize)
        await comfyPage.workflow.reloadAndWaitForApp()
      })

      await test.step('Restore the width without changing viewport scale', async () => {
        await expect
          .poll(async () => measureWidth('Save Image'))
          .toBeCloseTo(referenceWidth, 0)

        await expect
          .poll(async () => measureWidth('KSampler'))
          .toBeGreaterThan(resizedWidth - 5)
        await expect
          .poll(async () => measureWidth('KSampler'))
          .toBeLessThan(resizedWidth + 5)
      })
    })

    test.describe('minimum size enforcement', () => {
      test('SW resize clamps width, keeping right edge fixed', async ({
        comfyPage,
      }) => {
        const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
        const box = (await node.boundingBox())!
        const getRight = async () => {
          const bounds = await node.boundingBox()
          return bounds ? bounds.x + bounds.width : -1
        }
        const getWidth = async () => (await node.boundingBox())?.width ?? -1

        const initialRight = await getRight()

        await node.resizeFromCorner('SW', box.width + 100, 0)

        const minScreenWidth = await comfyPage.page.evaluate(() => {
          const node = window.app!.graph.nodes.find(
            (n) => n.title === 'KSampler',
          )!
          return Math.ceil(node.computeSize()[0]) * window.app!.canvas.ds.scale
        })

        await expect.poll(getRight).toBeCloseTo(initialRight, 0)
        await expect.poll(getWidth).toBeCloseTo(minScreenWidth, 0)
      })

      test('NE resize clamps height at its lower bound', async ({
        comfyPage,
      }) => {
        const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
        const getBottom = async () => {
          const bounds = await node.boundingBox()
          return bounds ? bounds.y + bounds.height : -1
        }
        const getHeight = async () => (await node.boundingBox())?.height ?? -1

        // Default nodes render at content-minimum height; grow from SE so NE
        // has room to shrink back down to the clamp.
        await node.resizeFromCorner('SE', 0, 200)

        const expandedBox = await node.boundingBox()
        assert(expandedBox, 'Node bounding box not found after SE grow')
        const bottomEdge = expandedBox.y + expandedBox.height

        // Overdrag once to hit the clamp, then again to prove further dragging
        // does not shrink past the minimum (idempotent clamp).
        await node.resizeFromCorner('NE', 0, expandedBox.height + 100)
        const clampedHeight = await getHeight()
        assert(
          clampedHeight !== -1,
          'Node bounding box not found after NE clamp',
        )
        expect(clampedHeight).toBeLessThan(expandedBox.height)

        await node.resizeFromCorner('NE', 0, 200)

        await expect.poll(getHeight).toBeCloseTo(clampedHeight, 0)
        await expect.poll(getBottom).toBeCloseTo(bottomEdge, 0)
      })
    })
  },
)
