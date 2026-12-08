import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { SelectionResizeHandles } from '@e2e/fixtures/components/SelectionResizeHandles'

test.describe('Selection resize handles', { tag: ['@canvas', '@node'] }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('default', {
      workflow: { extra: { ds: { scale: 0.75, offset: [40, 60] } } }
    })
  })

  for (const { renderer, tag } of [
    { renderer: 'classic', tag: [] },
    { renderer: 'Vue', tag: ['@vue-nodes'] }
  ]) {
    test(
      `resizes a selection from its handles, cancels with Escape and undoes in the ${renderer} renderer`,
      { tag },
      async ({ comfyPage, comfyMouse }) => {
        const handles = new SelectionResizeHandles(comfyPage.page)
        const clip = await comfyPage.nodeOps.getNodeRefById(7)
        const sampler = await comfyPage.nodeOps.getNodeRefById(3)
        const layout = async () => {
          const left = await clip.getBounding()
          const right = await sampler.getBounding()
          return {
            left: left.x,
            gap: right.x - (left.x + left.width),
            widths: [left.width, right.width],
            heights: [left.height, right.height]
          }
        }
        const dragPixels = 90
        const growth = dragPixels / 0.75
        const before = await layout()

        await test.step('Select both CLIP Text Encode nodes and KSampler', async () => {
          await comfyPage.nodeOps.selectNodes([
            'CLIP Text Encode (Prompt)',
            'KSampler'
          ])
          await expect(
            comfyPage.nodeOps.getSelectedGraphNodesCount()
          ).resolves.toBe(3)
          await expect(handles.all).toHaveCount(8)
        })

        await test.step('Drag the right handle outward', async () => {
          await comfyMouse.dragElementBy(handles.right, { x: dragPixels })

          await expect
            .poll(async () => {
              const { widths } = await layout()
              return widths[0] + widths[1]
            })
            .toBeCloseTo(before.widths[0] + before.widths[1] + growth, 0)
          const widened = await layout()
          expect(widened.left, 'left edge stays anchored').toBeCloseTo(
            before.left,
            1
          )
          expect(widened.gap, 'gap between the nodes').toBeCloseTo(
            before.gap,
            1
          )
          expect(widened.heights, 'a side handle leaves heights alone').toEqual(
            before.heights
          )
          for (const index of [0, 1])
            expect(
              widened.widths[index],
              'each node takes a share of the growth'
            ).toBeGreaterThan(before.widths[index] + growth / 4)
        })

        const widened = await layout()

        await test.step('Drag the bottom right corner and press Escape before releasing', async () => {
          const corner = await handles.centerOf(handles.bottomRight)
          await comfyMouse.move(corner)
          await comfyMouse.drag({ x: corner.x + 90, y: corner.y + 70 })
          await expect
            .poll(async () => (await layout()).heights[0])
            .toBeGreaterThan(widened.heights[0] + 20)

          await comfyPage.page.keyboard.press('Escape')
          await comfyMouse.drop()

          await expect
            .poll(layout, 'Escape restores the layout from before the drag')
            .toEqual(widened)
        })

        await test.step('Undo once', async () => {
          await comfyPage.keyboard.undo()

          await expect
            .poll(layout, 'one undo reverses the resize; Escape recorded none')
            .toEqual(before)
        })
      }
    )
  }

  test('keeps the dragged edge under the pointer when the canvas zooms mid-drag', async ({
    comfyPage,
    comfyMouse
  }) => {
    const handles = new SelectionResizeHandles(comfyPage.page)
    await comfyPage.nodeOps.selectNodes([
      'CLIP Text Encode (Prompt)',
      'KSampler'
    ])
    await expect(handles.all).toHaveCount(8)
    const start = await handles.centerOf(handles.right)
    const scaleBefore = await comfyPage.canvasOps.getScale()
    const pointer = { x: start.x + 100, y: start.y }

    await test.step('Start dragging the right handle outward', async () => {
      await comfyMouse.move(start)
      await comfyMouse.drag({ x: start.x + 40, y: start.y })
    })

    await test.step('Zoom in with the wheel, then keep dragging', async () => {
      await comfyMouse.wheel(0, -300)
      await expect
        .poll(() => comfyPage.canvasOps.getScale())
        .toBeGreaterThan(scaleBefore)
      await comfyMouse.move(pointer)

      await expect
        .poll(
          async () =>
            Math.abs((await handles.centerOf(handles.right)).x - pointer.x),
          'distance from the pointer to the handle it is dragging'
        )
        .toBeLessThan(2)
      await comfyMouse.drop()
    })
  })

  test('pinning a selected node hides the handles until it is unpinned', async ({
    comfyPage
  }) => {
    const handles = new SelectionResizeHandles(comfyPage.page)
    const clip = await comfyPage.nodeOps.getNodeRefById(6)
    const sampler = await comfyPage.nodeOps.getNodeRefById(3)

    await test.step('Select KSampler alone', async () => {
      await sampler.click('title')
      await expect(handles.all, 'a single node has its own resize').toHaveCount(
        0
      )
    })

    await test.step('Add CLIP Text Encode to the selection', async () => {
      await clip.click('title', { modifiers: ['Control'] })
      await expect(handles.all).toHaveCount(8)
    })

    await test.step('Press P to pin the selected nodes', async () => {
      await comfyPage.keyboard.press('KeyP')
      await expect(sampler).toBePinned()
      await expect(handles.all).toHaveCount(0)
    })

    await test.step('Press P again to unpin them', async () => {
      await comfyPage.keyboard.press('KeyP')
      await expect(sampler).not.toBePinned()
      await expect(handles.all).toHaveCount(8)
    })
  })
})
