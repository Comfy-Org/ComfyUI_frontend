import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { SelectionResizeHandles } from '@e2e/fixtures/components/SelectionResizeHandles'
import { requireBoundingBox } from '@e2e/fixtures/utils/locatorBox'

import { SELECTION_BOUNDS_PADDING } from '@/base/common/selectionBounds'

test.describe('Selection resize handles', { tag: ['@canvas', '@node'] }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('default', {
      workflow: { extra: { ds: { scale: 0.75, offset: [40, 60] } } },
    })
  })

  for (const { renderer, tag } of [
    { renderer: 'classic', tag: [] },
    { renderer: 'Vue', tag: ['@vue-nodes'] },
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
            heights: [left.height, right.height],
          }
        }
        const dragPixels = 90
        const growth = 120
        const before = await layout()
        const belowKSampler = async () => {
          const edge = await requireBoundingBox(handles.right)
          return { x: edge.x + edge.width / 2, y: edge.y + edge.height * 0.8 }
        }

        await test.step('Select both CLIP Text Encode nodes and KSampler', async () => {
          await comfyPage.nodeOps.selectNodes([
            'CLIP Text Encode (Prompt)',
            'KSampler',
          ])
          await expect
            .poll(() => comfyPage.nodeOps.getSelectedGraphNodesCount())
            .toBe(3)
          await expect(handles.all).toHaveCount(8)
        })

        await test.step('Hover the right edge of the selection box, below KSampler', async () => {
          await handles.expectHidden(
            handles.right,
            'handles stay hidden until hovered',
          )

          await comfyMouse.move(await belowKSampler())

          await expect(handles.right).toHaveCSS('cursor', 'ew-resize')
          await handles.expectRevealed(handles.right)
          await expect
            .poll(
              async () =>
                (await handles.anchorOf(handles.right)).y -
                (await handles.centerOf(handles.right)).y,
              'the handle is drawn at the middle of its edge',
            )
            .toBeCloseTo(0, 0)
          await handles.expectHidden(
            handles.bottomRight,
            'only the hovered handle is revealed',
          )
        })

        await test.step('Drag the right edge outward from there', async () => {
          const grip = await belowKSampler()
          await comfyMouse.dragAndDrop(grip, {
            x: grip.x + dragPixels,
            y: grip.y,
          })

          await expect
            .poll(async () => {
              const { widths } = await layout()
              return widths[0] + widths[1]
            })
            .toBeCloseTo(before.widths[0] + before.widths[1] + growth, 0)
          const widened = await layout()
          expect(widened.left, 'left edge stays anchored').toBeCloseTo(
            before.left,
            1,
          )
          expect(widened.gap, 'gap between the nodes').toBeCloseTo(
            before.gap,
            1,
          )
          expect(widened.heights, 'a side handle leaves heights alone').toEqual(
            before.heights,
          )
          expect(
            widened.widths[0],
            'the CLIP node takes a share of the growth',
          ).toBeGreaterThan(before.widths[0] + 30)
          expect(
            widened.widths[1],
            'KSampler takes a share of the growth',
          ).toBeGreaterThan(before.widths[1] + 30)
        })

        const widened = await layout()

        await test.step('Drag the bottom right corner and press Escape before releasing', async () => {
          const corner = await handles.centerOf(handles.bottomRight)
          await comfyMouse.move(corner)
          await comfyMouse.drag({ x: corner.x + 90, y: corner.y + 70 })
          await expect
            .poll(async () => (await layout()).heights[0])
            .toBeGreaterThan(widened.heights[0] + 20)
          await expect
            .poll(
              async () => (await layout()).widths[1],
              'a corner drag also widens from the right edge',
            )
            .toBeGreaterThan(widened.widths[1] + 20)

          await comfyPage.keyboard.press('Escape')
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
      },
    )
  }

  test('keeps the dragged edge under the pointer when the canvas zooms mid-drag', async ({
    comfyPage,
    comfyMouse,
  }) => {
    const handles = new SelectionResizeHandles(comfyPage.page)
    await comfyPage.nodeOps.selectNodes([
      'CLIP Text Encode (Prompt)',
      'KSampler',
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
          'distance from the pointer to the handle it is dragging',
        )
        .toBeLessThan(2)
      await comfyMouse.drop()
    })
  })

  test('keeps the dragged handle revealed when the pointer outruns it', async ({
    comfyPage,
    comfyMouse,
  }) => {
    const handles = new SelectionResizeHandles(comfyPage.page)
    await comfyPage.nodeOps.selectNodes([
      'CLIP Text Encode (Prompt)',
      'KSampler',
    ])
    await expect(handles.all).toHaveCount(8)
    const start = await handles.centerOf(handles.right)
    const pointer = { x: start.x - 700, y: start.y + 120 }

    await test.step('Drag the right handle far past the left edge', async () => {
      await comfyMouse.move(start)
      await comfyMouse.drag(pointer)

      await expect
        .poll(
          async () => (await handles.centerOf(handles.right)).x,
          'the right edge follows the drag',
        )
        .toBeLessThan(start.x - 100)
      expect(
        (await handles.centerOf(handles.right)).x,
        'the nodes stop at their minimum width, short of the pointer',
      ).toBeGreaterThan(pointer.x + 100)
      await handles.expectRevealed(handles.right)
    })

    await test.step('Release', async () => {
      await comfyMouse.drop()
      await handles.expectHidden(handles.right)
    })
  })

  test('pinning one selected node hides the handles until it is unpinned', async ({
    comfyPage,
  }) => {
    const handles = new SelectionResizeHandles(comfyPage.page)
    const upperClip = await comfyPage.nodeOps.getNodeRefById(6)
    const lowerClip = await comfyPage.nodeOps.getNodeRefById(7)
    const sampler = await comfyPage.nodeOps.getNodeRefById(3)
    const selectBothClips = async () => {
      await upperClip.click('title')
      await lowerClip.click('title', { modifiers: ['Control'] })
      await expect(handles.all).toHaveCount(8)
    }

    await test.step('Select both CLIP Text Encode nodes and hover the right edge of the box', async () => {
      await selectBothClips()
      await handles.right.hover()
      await handles.expectRevealed(handles.right)
    })

    await test.step('Select KSampler alone and press P to pin it', async () => {
      await sampler.click('title')
      await expect(handles.all, 'a single node has its own resize').toHaveCount(
        0,
      )
      await comfyPage.keyboard.press('KeyP')
      await expect(sampler).toBePinned()
    })

    await test.step('Select both CLIP Text Encode nodes again', async () => {
      await selectBothClips()
    })

    await test.step('Add the pinned KSampler to the selection', async () => {
      await sampler.click('title', { modifiers: ['Control'] })
      await expect
        .poll(() => comfyPage.nodeOps.getSelectedGraphNodesCount())
        .toBe(3)
      await expect(
        handles.all,
        'one pinned node keeps the whole selection from resizing',
      ).toHaveCount(0)
    })

    await test.step('Remove both CLIP Text Encode nodes from the selection and press P to unpin KSampler', async () => {
      await upperClip.click('title', { modifiers: ['Control'] })
      await lowerClip.click('title', { modifiers: ['Control'] })
      await expect
        .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
        .toEqual(['3'])
      await comfyPage.keyboard.press('KeyP')
      await expect(sampler).not.toBePinned()
    })

    await test.step('Add a CLIP Text Encode node to the selection again and hover the right edge', async () => {
      await upperClip.click('title', { modifiers: ['Control'] })
      await expect(handles.all).toHaveCount(8)
      await handles.right.hover()
      await handles.expectRevealed(handles.right)
    })
  })
})

test.describe(
  'Selection resize handle hit areas',
  { tag: ['@canvas', '@node'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('default', {
        workflow: { extra: { ds: { scale: 0.75, offset: [40, 60] } } },
      })
    })

    test(
      'a link dragged from a slot on the edge of the selection box leaves the selection size alone',
      { tag: '@vue-nodes' },
      async ({ comfyPage, comfyMouse }) => {
        const handles = new SelectionResizeHandles(comfyPage.page)
        const sampler = await comfyPage.nodeOps.getNodeRefById(3)
        await comfyPage.nodeOps.selectNodes([
          'CLIP Text Encode (Prompt)',
          'KSampler',
        ])
        await expect(handles.all).toHaveCount(8)
        const before = await sampler.getBounding()
        const slot = await requireBoundingBox(
          comfyPage.vueNodes.getOutputSlotConnectionDot('3', 0),
        )
        const onBoxEdge = {
          x: (await handles.anchorOf(handles.right)).x,
          y: slot.y + slot.height / 2,
        }
        await handles.expectCovers(
          handles.right,
          onBoxEdge,
          'the press lands on the right handle',
        )

        await comfyMouse.move(onBoxEdge)
        await comfyMouse.drag({ x: onBoxEdge.x + 120, y: onBoxEdge.y + 30 })

        await expect
          .poll(
            () =>
              comfyPage.page.evaluate(
                () => window.app!.canvas.linkConnector.isConnecting,
              ),
            'the press starts a link from the KSampler output',
          )
          .toBe(true)
        expect(
          await sampler.getBounding(),
          'the selection is not resized',
        ).toEqual(before)
        await comfyMouse.drop()
      },
    )

    test('a drag from inside a selected node corner leaves the selection size alone when zoomed far out', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const handles = new SelectionResizeHandles(comfyPage.page)
      const upperClip = await comfyPage.nodeOps.getNodeRefById(6)
      const lowerClip = await comfyPage.nodeOps.getNodeRefById(7)
      await comfyPage.nodeOps.selectNodes(['CLIP Text Encode (Prompt)'])
      await expect(handles.all).toHaveCount(8)
      const topWidth = async () => (await requireBoundingBox(handles.top)).width
      const widthBeforeZoom = await topWidth()
      await comfyPage.canvasOps.setScale(0.2)
      await expect
        .poll(topWidth, 'the handles follow the zoom')
        .toBeLessThan(widthBeforeZoom / 2)
      const before = {
        upper: await upperClip.getBounding(),
        lower: await lowerClip.getBounding(),
      }
      const mark = await requireBoundingBox(handles.markOf(handles.bottomRight))
      const insideLowerClip = { x: mark.x + 1, y: mark.y + 1 }

      await comfyMouse.dragAndDrop(insideLowerClip, {
        x: insideLowerClip.x + 40,
        y: insideLowerClip.y,
      })

      await expect
        .poll(
          () => lowerClip.getBounding(),
          'the drag acts on the node under the pointer',
        )
        .not.toEqual(before.lower)
      expect(
        (await upperClip.getBounding()).width,
        'the selection is not resized',
      ).toBe(before.upper.width)
    })

    test('a right-click on a handle reaches the node under it', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const clip = { x: 400, y: 200, width: 430, height: 180 }
      await comfyPage.workflow.loadWorkflow('default', {
        nodes: {
          '6': { pos: [clip.x, clip.y], size: [clip.width, clip.height] },
          '7': { pos: [clip.x, clip.y + 240], size: [clip.width, clip.height] },
          '3': {
            pos: [
              clip.x + clip.width + SELECTION_BOUNDS_PADDING,
              clip.y - SELECTION_BOUNDS_PADDING,
            ],
          },
        },
        workflow: { extra: { ds: { scale: 0.75, offset: [40, 60] } } },
      })
      const handles = new SelectionResizeHandles(comfyPage.page)
      await comfyPage.nodeOps.selectNodes(['CLIP Text Encode (Prompt)'])
      await expect(handles.all).toHaveCount(8)
      const corner = await requireBoundingBox(handles.topRight)

      await comfyMouse.click(
        corner.x + corner.width * 0.75,
        corner.y + corner.height * 0.75,
        { button: 'right' },
      )

      await expect(
        comfyPage.contextMenu.menuItem('Properties Panel'),
      ).toBeVisible()
      await expect
        .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
        .toEqual(['3'])
    })
  },
)
