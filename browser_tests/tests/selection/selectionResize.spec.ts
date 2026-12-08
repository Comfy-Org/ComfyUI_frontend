import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { SelectionResizeHandles } from '@e2e/fixtures/components/SelectionResizeHandles'

const SELECTION_PADDING = 10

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
        const belowTopRightCorner = async () => {
          const corner = await handles.anchorOf(handles.topRight)
          return { x: corner.x, y: corner.y + 40 }
        }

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

        await test.step('Hover the right edge of the selection box, near its top', async () => {
          await expect(
            handles.markOf(handles.right),
            'handles stay hidden until hovered'
          ).toHaveCSS('opacity', '0')

          await comfyMouse.move(await belowTopRightCorner())

          await expect(handles.right).toHaveCSS('cursor', 'ew-resize')
          await expect(handles.markOf(handles.right)).toHaveCSS('opacity', '1')
          await expect(
            handles.markOf(handles.bottomRight),
            'only the hovered handle is revealed'
          ).toHaveCSS('opacity', '0')
        })

        await test.step('Drag the right edge outward from there', async () => {
          const grip = await belowTopRightCorner()
          await comfyMouse.dragAndDrop(grip, {
            x: grip.x + dragPixels,
            y: grip.y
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

  test('keeps the dragged handle revealed when the pointer outruns it', async ({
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
    const pointer = { x: start.x - 700, y: start.y + 120 }

    await comfyMouse.move(start)
    await comfyMouse.drag(pointer)

    await expect
      .poll(
        async () => (await handles.centerOf(handles.right)).x - pointer.x,
        'the nodes stop at their minimum width, short of the pointer'
      )
      .toBeGreaterThan(100)
    await expect(handles.markOf(handles.right)).toHaveCSS('opacity', '1')
    await comfyMouse.drop()
    await expect(handles.markOf(handles.right)).toHaveCSS('opacity', '0')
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

    await test.step('Hover the right edge of the selection box', async () => {
      await handles.right.hover()
      await expect(handles.markOf(handles.right)).toHaveCSS('opacity', '1')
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

    await test.step('Hover the right edge again', async () => {
      await handles.right.hover()
      await expect(handles.markOf(handles.right)).toHaveCSS('opacity', '1')
    })
  })
})

test.describe(
  'Selection resize handle hit areas',
  { tag: ['@canvas', '@node'] },
  () => {
    test(
      'leaves a selected node title under the top edge clickable when zoomed far out',
      { tag: '@vue-nodes' },
      async ({ comfyPage, comfyMouse }) => {
        await comfyPage.workflow.loadWorkflow('default', {
          workflow: { extra: { ds: { scale: 0.5, offset: [40, 60] } } }
        })
        const handles = new SelectionResizeHandles(comfyPage.page)
        await comfyPage.vueNodes.selectNodes(['3', '8'])
        await comfyPage.canvasOps.setScale(0.2)
        await expect(handles.top).toBeVisible()
        const sampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
        const title = await sampler.header.boundingBox()
        if (!title) throw new Error('KSampler title should have layout')
        const titleEdge = {
          x: (await handles.centerOf(handles.top)).x,
          y: title.y + 1
        }

        await test.step('Right-click the top edge of the KSampler title', async () => {
          await comfyMouse.click(titleEdge.x, titleEdge.y, { button: 'right' })
          await expect(comfyPage.contextMenu.menuItem('Rename')).toBeVisible()
          await comfyPage.page.keyboard.press('Escape')
          await expect(comfyPage.contextMenu.menuItem('Rename')).toBeHidden()
        })

        await test.step('Click the same spot', async () => {
          await comfyMouse.click(titleEdge.x, titleEdge.y)
          await expect
            .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
            .toEqual(['3'])
        })
      }
    )

    test('a drag from inside a selected node corner leaves the selection size alone when zoomed far out', async ({
      comfyPage,
      comfyMouse
    }) => {
      await comfyPage.workflow.loadWorkflow('default', {
        workflow: { extra: { ds: { scale: 0.75, offset: [40, 60] } } }
      })
      const handles = new SelectionResizeHandles(comfyPage.page)
      const upperClip = await comfyPage.nodeOps.getNodeRefById(6)
      const lowerClip = await comfyPage.nodeOps.getNodeRefById(7)
      await comfyPage.nodeOps.selectNodes(['CLIP Text Encode (Prompt)'])
      await comfyPage.canvasOps.setScale(0.2)
      await expect(handles.all).toHaveCount(8)
      const before = {
        upper: await upperClip.getBounding(),
        lower: await lowerClip.getBounding()
      }
      const mark = await handles.markOf(handles.bottomRight).boundingBox()
      if (!mark) throw new Error('corner mark should have layout')
      const insideLowerClip = { x: mark.x + 1, y: mark.y + 1 }

      await comfyMouse.dragAndDrop(insideLowerClip, {
        x: insideLowerClip.x + 40,
        y: insideLowerClip.y
      })

      await expect
        .poll(
          () => lowerClip.getBounding(),
          'the drag acts on the node under the pointer'
        )
        .not.toEqual(before.lower)
      expect(
        (await upperClip.getBounding()).width,
        'the selection is not resized'
      ).toBe(before.upper.width)
    })

    for (const { renderer, tag, nodeMenuItem } of [
      { renderer: 'classic', tag: [], nodeMenuItem: 'Properties Panel' },
      { renderer: 'Vue', tag: ['@vue-nodes'], nodeMenuItem: 'Rename' }
    ]) {
      test(
        `a right-click on a handle reaches the node under it in the ${renderer} renderer`,
        { tag },
        async ({ comfyPage, comfyMouse }) => {
          const clipTop = 186
          const clipRight = 413 + 425
          await comfyPage.workflow.loadWorkflow('default', {
            nodes: {
              '3': {
                pos: [
                  clipRight + SELECTION_PADDING,
                  clipTop - SELECTION_PADDING
                ]
              }
            },
            workflow: { extra: { ds: { scale: 0.75, offset: [40, 60] } } }
          })
          const handles = new SelectionResizeHandles(comfyPage.page)
          await comfyPage.nodeOps.selectNodes(['CLIP Text Encode (Prompt)'])
          await expect(handles.all).toHaveCount(8)
          const corner = await handles.centerOf(handles.topRight)

          await comfyMouse.click(corner.x + 5, corner.y + 5, {
            button: 'right'
          })

          await expect(
            comfyPage.contextMenu.menuItem(nodeMenuItem)
          ).toBeVisible()
          await expect
            .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
            .toEqual(['3'])
        }
      )
    }
  }
)
