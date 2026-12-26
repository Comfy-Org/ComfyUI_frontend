import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import {
  BLUE,
  PACK_RENDERERS,
  PACK_TAGS,
  RED,
  addPackNode,
  countColor,
  expectPackLoaded,
  expectSplitColors,
  keepMixlabOffNodeDrawHooks,
  legacyWidgetPoint,
  nodeBodyPoint,
  nodeScreenRect,
  nodeGeometry,
  paddedNodeRect,
  redrawCanvas,
  showEmptyGraphAtZoomOne,
  widgetState,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  REROUTE,
  RELAY,
  LABEL,
  POWER_LORA,
  BYPASS_MODE,
  FAST_GROUPS_BYPASSER,
  FAST_GROUPS_MUTER,
  MUTE_MODE,
  addImageComparerWithRunOutput,
  deliverComparerImages,
  grayLabelPixels,
  expectGroupToggledFromFastGroupsNode,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.rgthree'

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `rgthree-comfy on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await expectPackLoaded(comfyPage, 'rgthree-comfy')
        await keepMixlabOffNodeDrawHooks(comfyPage)
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Image Comparer (run output delivered by an `executed` message) shows image B left of the hovered point', async ({
        comfyPage,
        comfyFiles,
      }) => {
        const id = await addImageComparerWithRunOutput(comfyPage)
        await deliverComparerImages(comfyPage, comfyFiles, id)
        const area = await nodeScreenRect(comfyPage, id)
        await comfyPage.canvasOps.moveMouseToEmptyArea()
        await expect
          .poll(() => countColor(comfyPage, area, RED), {
            message: 'image A drawn',
          })
          .toBeGreaterThan(20_000)
        expect(await countColor(comfyPage, area, BLUE), 'idle image B').toBe(0)

        const hover = await nodeBodyPoint(comfyPage, id, 0.3, 0.6)
        await comfyPage.page.mouse.move(hover.x, hover.y, { steps: 4 })

        await expect(async () => {
          const red = await countColor(comfyPage, area, RED)
          const blue = await countColor(comfyPage, area, BLUE)
          expect(blue, 'image B left of the pointer').toBeGreaterThan(10_000)
          expect(blue / (red + blue), 'share of image B').toBeGreaterThan(0.15)
          expect(blue / (red + blue), 'share of image B').toBeLessThan(0.45)
        }).toPass({ timeout: 10_000 })
        await expectSplitColors(comfyPage, hover, BLUE, RED)
      })

      test('Image Comparer in Click mode (comparer_mode property) shows image B while the button is held', async ({
        comfyPage,
        comfyFiles,
      }) => {
        const id = await addImageComparerWithRunOutput(comfyPage)
        await comfyPage.page.evaluate((nodeId) => {
          window.app!.graph.getNodeById(nodeId)!.properties.comparer_mode =
            'Click'
        }, id)
        await deliverComparerImages(comfyPage, comfyFiles, id)
        const area = await nodeScreenRect(comfyPage, id)
        await expect
          .poll(() => countColor(comfyPage, area, RED), {
            message: 'image A drawn',
          })
          .toBeGreaterThan(20_000)

        const press = await nodeBodyPoint(comfyPage, id, 0.5, 0.6)
        await comfyPage.page.mouse.move(press.x, press.y)
        await comfyPage.page.mouse.down()
        await expect
          .poll(() => countColor(comfyPage, area, BLUE), {
            message: 'image B while held',
          })
          .toBeGreaterThan(20_000)
        await comfyPage.page.mouse.up()
        await expect
          .poll(() => countColor(comfyPage, area, BLUE), {
            message: 'image B after release',
          })
          .toBe(0)
        expect(await countColor(comfyPage, area, RED)).toBeGreaterThan(20_000)
      })

      test('Reroute moves with the pointer while Shift+Z is held', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(comfyPage, REROUTE, [400, 300])
        const start = await nodeBodyPoint(comfyPage, id, 0.5, 0.5)
        await comfyPage.page.mouse.click(start.x, start.y)
        await expect
          .poll(() =>
            comfyPage.page.evaluate(
              (nodeId) =>
                window.app!.canvas.selectedItems.has(
                  window.app!.graph.getNodeById(nodeId)!,
                ),
              id,
            ),
          )
          .toBe(true)
        const { pos: before } = await nodeGeometry(comfyPage, id)

        const { keyboard, mouse } = comfyPage.page
        await mouse.move(start.x + 5, start.y + 5)
        await keyboard.down('Shift')
        await keyboard.down('KeyZ')
        await mouse.move(start.x + 125, start.y + 85, { steps: 8 })
        await keyboard.up('KeyZ')
        await keyboard.up('Shift')

        await expect(async () => {
          const { pos } = await nodeGeometry(comfyPage, id)
          expect(
            pos[0] - before[0],
            'x moved with the pointer',
          ).toBeGreaterThan(60)
          expect(
            pos[1] - before[1],
            'y moved with the pointer',
          ).toBeGreaterThan(40)
        }).toPass({ timeout: 10_000 })
      })

      test('Reroute draws its title as a label when showLabel is set', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(comfyPage, REROUTE, [300, 300], [160, 30])
        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          node.title = 'HELLO'
          node.setProperty('showLabel', false)
        }, id)
        const withoutLabel = await grayLabelPixels(comfyPage, id)
        await comfyPage.page.evaluate((nodeId) => {
          window.app!.graph.getNodeById(nodeId)!.setProperty('showLabel', true)
        }, id)

        await expect
          .poll(
            async () => (await grayLabelPixels(comfyPage, id)) - withoutLabel,
            {
              message: 'label pixels added by showLabel',
            },
          )
          .toBeGreaterThan(30)
      })

      test('Mute / Bypass Relay draws its mode mapping when it differs from the default', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(comfyPage, RELAY, [300, 300], [360, 80])
        const statusColor = await comfyPage.page.evaluate(() => {
          window.LiteGraph!.WIDGET_SECONDARY_TEXT_COLOR = '#ff00ff'
          return [255, 0, 255] as const
        })
        const area = await paddedNodeRect(comfyPage, id)
        const defaultMapping = await countColor(
          comfyPage,
          area,
          statusColor,
          30,
        )
        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          node.setProperty('on_muted_inputs', 'ACTIVE')
          node.setSize([360, 97])
        }, id)

        await expect
          .poll(
            async () =>
              (await countColor(
                comfyPage,
                await paddedNodeRect(comfyPage, id),
                statusColor,
                30,
              )) - defaultMapping,
            { message: 'status text pixels' },
          )
          .toBeGreaterThan(40)
      })

      test('Label opens its properties panel on double-click', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(comfyPage, LABEL, [300, 200], [300, 80])
        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          node.title = 'LABEL TEXT'
          node.setProperty('fontSize', 40)
        }, id)
        await comfyPage.nextFrame()
        const target = await nodeBodyPoint(comfyPage, id, 0.5, 0.5)

        await comfyPage.page.mouse.dblclick(target.x, target.y, { delay: 5 })

        await expect(
          comfyPage.page.locator('.litegraph.dialog .dialog-title', {
            hasText: 'LABEL TEXT',
          }),
        ).toBeVisible()
      })

      test('Power Lora Loader row toggles off and steps strength up when clicked', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(
          comfyPage,
          POWER_LORA,
          [100, 100],
          [420, 220],
        )
        const widgetName = await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          const addRow: unknown = Reflect.get(node, 'addNewLoraWidget')
          if (typeof addRow !== 'function') return null
          const widget: { name: string } = addRow.call(node, 'demo.safetensors')
          window.app!.canvas.setDirty(true, true)
          return widget.name
        }, id)
        expect(widgetName, 'addNewLoraWidget is the pack API').not.toBeNull()
        const row = widgetName!
        const rowValue = (key: 'on' | 'strength') =>
          widgetState(comfyPage, id, row, ['value', key])
        const hitArea = async (area: 'toggle' | 'strengthInc') => {
          await expect
            .poll(async () => {
              await redrawCanvas(comfyPage)
              return widgetState(comfyPage, id, row, [
                'hitAreas',
                area,
                'bounds',
                '1',
              ])
            })
            .toBeGreaterThan(0)
          const [x, width] = (await widgetState(comfyPage, id, row, [
            'hitAreas',
            area,
            'bounds',
          ])) as number[]
          return legacyWidgetPoint(comfyPage, id, row, x + width / 2, 10)
        }
        expect(await rowValue('on')).toBe(true)

        const toggle = await hitArea('toggle')
        await comfyPage.page.mouse.click(toggle.x, toggle.y)
        await expect.poll(() => rowValue('on')).toBe(false)

        const increment = await hitArea('strengthInc')
        await comfyPage.page.mouse.click(increment.x, increment.y)
        await expect.poll(() => rowValue('strength')).toBeCloseTo(1.05, 5)
      })

      test('Fast Groups Bypasser bypasses the nodes of a group when its toggle is clicked', async ({
        comfyPage,
      }) => {
        await expectGroupToggledFromFastGroupsNode(
          comfyPage,
          FAST_GROUPS_BYPASSER,
          BYPASS_MODE,
        )
      })

      test('Fast Groups Muter mutes the nodes of a group when its toggle is clicked', async ({
        comfyPage,
      }) => {
        await expectGroupToggledFromFastGroupsNode(
          comfyPage,
          FAST_GROUPS_MUTER,
          MUTE_MODE,
        )
      })
    },
  )
}
