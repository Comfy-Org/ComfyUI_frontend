import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { screenPixelAt } from '@e2e/fixtures/utils/screenPixel'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

test.describe(
  'Legacy widget drawing past its row',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
    })

    test('shows a marker drawn across the widget corner while the widget above keeps its clicks', async ({
      comfyPage
    }, testInfo) => {
      const nodeId = toNodeId(
        await comfyPage.page.evaluate(() => {
          const LiteGraph = window.LiteGraph!
          class BleedProbe extends LiteGraph.LGraphNode {
            constructor(title: string) {
              super(title)
              this.addWidget('text', 'neighbour', '', () => {})
              this.addCustomWidget({
                name: 'marker',
                type: 'bleed_probe',
                value: 0,
                options: {},
                y: 0,
                computeSize: () => [200, 40],
                draw(ctx, _node, _width, y) {
                  ctx.fillStyle = '#ff00ff'
                  ctx.fillRect(-6, y - 6, 12, 12)
                },
                mouse(this: { value: number }) {
                  this.value++
                  return true
                }
              })
            }
          }
          LiteGraph.registerNodeType('test/BleedProbe', BleedProbe)
          const node = LiteGraph.createNode('test/BleedProbe')!
          node.pos = [400, 200]
          window.app!.graph.add(node)
          return String(node.id)
        })
      )
      const node = comfyPage.vueNodes.getNodeLocator(nodeId)
      const canvas = node.getByTestId(TestIds.widgets.legacyCanvas)
      const hitArea = node.getByTestId(TestIds.widgets.legacyHitArea)
      const neighbour = node.getByRole('textbox', { name: 'neighbour' })
      await expect(hitArea).toBeVisible()
      await expect(neighbour).toBeVisible()
      const readMarkerMouseCalls = () =>
        comfyPage.page.evaluate(
          (id) =>
            window
              .app!.graph.getNodeById(id)!
              .widgets!.find((widget) => widget.name === 'marker')!.value,
          nodeId
        )

      await test.step('paints the marker outside the widget rect', async () => {
        const widgetBox = (await hitArea.boundingBox())!
        await expect
          .poll(() =>
            screenPixelAt(comfyPage.page, {
              x: widgetBox.x - 2,
              y: widgetBox.y - 2
            })
          )
          .toEqual([
            expect.closeTo(255, -1),
            expect.closeTo(0, -1),
            expect.closeTo(255, -1),
            255
          ])
      })

      await test.step('capture the bleed region on Nodes 2.0', async () => {
        const nodeBox = (await node.boundingBox())!
        await testInfo.attach('nodes-2.0-legacy-widget-bleed', {
          body: await comfyPage.page.screenshot({
            clip: {
              x: nodeBox.x - 16,
              y: nodeBox.y - 16,
              width: nodeBox.width + 32,
              height: nodeBox.height + 32
            }
          }),
          contentType: 'image/png'
        })
      })

      await test.step('a click on the widget above inside the bleed reaches that widget', async () => {
        const neighbourBox = (await neighbour.boundingBox())!
        const widgetBox = (await hitArea.boundingBox())!
        const canvasBox = (await canvas.boundingBox())!
        const point = {
          x: neighbourBox.x + neighbourBox.width - 16,
          y: neighbourBox.y + neighbourBox.height - 1
        }
        expect(
          point.y,
          'click point is below the top of the bleed canvas'
        ).toBeGreaterThan(canvasBox.y)
        expect(
          point.y,
          'click point is above the legacy widget rect'
        ).toBeLessThan(widgetBox.y)

        await comfyPage.page.mouse.click(point.x, point.y)

        await expect(neighbour).toBeFocused()
        expect(await readMarkerMouseCalls()).toBe(0)
      })
    })
  }
)
