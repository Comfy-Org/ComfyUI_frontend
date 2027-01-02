import { REPORTED_ERROR_PREFIX } from '@comfyorg/shared-frontend-utils/telemetry'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { collectConsoleErrors } from '@e2e/fixtures/utils/consoleErrorCollector'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import {
  CLEAR_PIXEL,
  FOREGROUND_MARKER,
  nodeIdOfType,
  overlayPixelAt,
  paintCovering,
  paintMarkers,
  screenPixelAt,
  SECOND_MARKER,
} from '@e2e/fixtures/utils/nodeForeground'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

test.describe(
  'Vue node foreground hooks',
  { tag: ['@vue-nodes', '@canvas'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('default')
      await fitToViewInstant(comfyPage)
    })

    test('draws above its node and hides under nodes stacked above', async ({
      comfyPage,
    }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      const target = await nodeIdOfType(comfyPage, 'KSampler')
      await paintMarkers(comfyPage, painter, target)

      await test.step('the marker over the painting node is visible', async () => {
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe(FOREGROUND_MARKER)
        await expect
          .poll(() => screenPixelAt(comfyPage, painter))
          .toBe(FOREGROUND_MARKER)
      })

      await test.step('resizing the canvas repaints the marker', async () => {
        const overlayWidth = () =>
          comfyPage.page.evaluate(() => window.app!.canvas.overlayCanvas!.width)
        const before = await overlayWidth()
        await comfyPage.page.setViewportSize({ width: 1000, height: 600 })
        await expect
          .poll(overlayWidth, { message: 'the overlay bitmap was resized' })
          .not.toBe(before)
        await comfyPage.nextFrame()
        expect(await overlayPixelAt(comfyPage, painter, 'corner')).toBe(
          FOREGROUND_MARKER,
        )
      })

      await test.step('a node stacked above hides the marker', async () => {
        await (await comfyPage.vueNodes.getFixtureByTitle('KSampler')).select()
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'center'))
          .toBe(CLEAR_PIXEL)
      })

      await test.step('raising the painting node shows the marker again', async () => {
        await (
          await comfyPage.vueNodes.getFixtureByTitle('Empty Latent Image')
        ).select()
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'center'))
          .toBe(FOREGROUND_MARKER)
      })
    })

    test('draws at the node opacity setting', async ({ comfyPage }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      const target = await nodeIdOfType(comfyPage, 'KSampler')
      await paintMarkers(comfyPage, painter, target)
      const markerAlpha = () =>
        overlayPixelAt(comfyPage, painter, 'corner').then((pixel) =>
          Number(pixel.split(',')[3]),
        )
      await expect.poll(markerAlpha).toBe(255)

      await comfyPage.settings.setSetting('Comfy.Node.Opacity', 0.5)

      await expect.poll(markerAlpha).toBeCloseTo(128, -1)

      await test.step('a translucent node stacked above still hides the marker', async () => {
        await (await comfyPage.vueNodes.getFixtureByTitle('KSampler')).select()
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'center'))
          .toBe(CLEAR_PIXEL)
      })
    })

    test('hides only what the Vue frame of a node above covers', async ({
      comfyPage,
    }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      const target = await nodeIdOfType(comfyPage, 'KSampler')
      const targetNode = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      await targetNode.select()
      await paintCovering(comfyPage, painter, target)

      await test.step('the rounded corner outside the frame keeps the marker', async () => {
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'frameCorner'))
          .toBe(FOREGROUND_MARKER)
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'titleBand'))
          .toBe(CLEAR_PIXEL)
      })

      await test.step('bounds widened by an extension do not widen the frame', async () => {
        await comfyPage.page.evaluate((target) => {
          window.app!.graph.getNodeById(target)!.onBounding = (bounds) => {
            bounds[0] -= 40
            bounds[2] += 80
          }
          window.app!.canvas.setDirty(true, true)
        }, target)
        await expect
          .poll(
            () =>
              comfyPage.page.evaluate((target) => {
                const node = window.app!.graph.getNodeById(target)!
                return node.boundingRect[0] - node.pos[0]
              }, target),
            { message: 'the canvas measured the widened bounds' },
          )
          .toBe(-40)
        await comfyPage.nextFrame()
        expect(await overlayPixelAt(comfyPage, target, 'beside')).toBe(
          FOREGROUND_MARKER,
        )
        expect(await overlayPixelAt(comfyPage, target, 'center')).toBe(
          CLEAR_PIXEL,
        )
      })

      await test.step('bounds moved away by an extension still hide the visible frame', async () => {
        await comfyPage.page.evaluate((target) => {
          window.app!.graph.getNodeById(target)!.onBounding = (bounds) => {
            bounds[0] -= 100_000
          }
          window.app!.canvas.setDirty(true, true)
        }, target)
        await expect
          .poll(
            () =>
              comfyPage.page.evaluate(
                (target) =>
                  window.app!.canvas.visible_nodes.some(
                    (node) => node.id === target,
                  ),
                target,
              ),
            { message: 'the canvas culls the node by its moved bounds' },
          )
          .toBe(false)
        await comfyPage.nextFrame()
        expect(await overlayPixelAt(comfyPage, target, 'center')).toBe(
          CLEAR_PIXEL,
        )
        await comfyPage.page.evaluate((target) => {
          window.app!.graph.getNodeById(target)!.onBounding = undefined
          window.app!.canvas.setDirty(true, true)
        }, target)
      })

      await test.step('a collapsed node hides only its compact header', async () => {
        await targetNode.toggleCollapse()
        await expect(
          comfyPage.page.getByTestId(`node-body-${target}`),
        ).toBeHidden()
        await comfyPage.page.evaluate(
          ({ painter, target }) => {
            const canvas = window.app!.canvas
            const node = canvas.graph!.getNodeById(target)!
            canvas.graph!.getNodeById(painter)!.pos = [
              node.pos[0] + 400,
              node.pos[1],
            ]
            canvas.ds.scale = 2
            canvas.ds.offset[0] = 50 - node.pos[0]
            canvas.ds.offset[1] = 100 - node.pos[1]
            canvas.setDirty(true, true)
          },
          { painter, target },
        )
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'underCollapsedHeader'))
          .toBe(FOREGROUND_MARKER)
        expect(await overlayPixelAt(comfyPage, target, 'frameTop')).toBe(
          CLEAR_PIXEL,
        )
      })

      await test.step('a headerless node still hides its title band', async () => {
        const headerless = await comfyPage.page.evaluate((target) => {
          const graph = window.app!.graph
          const replaced = graph.getNodeById(target)!
          Object.assign(replaced.constructor, {
            title_mode: window.LiteGraph!.NO_TITLE,
          })
          const node = window.LiteGraph!.createNode(replaced.type)!
          node.pos = [replaced.pos[0], replaced.pos[1]]
          graph.remove(replaced)
          graph.add(node)
          return node.id
        }, target)
        await paintCovering(comfyPage, painter, headerless, '#00f')
        await expect
          .poll(() => overlayPixelAt(comfyPage, headerless, 'beside'), {
            message: 'the overlay shows the replacement paint',
          })
          .toBe(SECOND_MARKER)
        await expect(
          comfyPage.page.getByTestId(`node-body-${headerless}`),
        ).toBeVisible()
        await expect(
          comfyPage.page.getByTestId(`node-header-${headerless}`),
        ).toHaveCount(0)
        expect(await overlayPixelAt(comfyPage, headerless, 'center')).toBe(
          CLEAR_PIXEL,
        )
        expect(await overlayPixelAt(comfyPage, headerless, 'titleBand')).toBe(
          CLEAR_PIXEL,
        )

        await comfyPage.page.evaluate((headerless) => {
          const canvas = window.app!.canvas
          const node = canvas.graph!.getNodeById(headerless)!
          const area = canvas.visible_area
          node.pos = [node.pos[0], area[1] + area[3] + 10]
          canvas.setDirty(true, true)
        }, headerless)
        await expect
          .poll(() => overlayPixelAt(comfyPage, headerless, 'besideFrameTop'), {
            message: 'the replacement paint follows the node offscreen',
          })
          .toBe(SECOND_MARKER)
        await expect
          .poll(
            () =>
              comfyPage.page.evaluate((headerless) => {
                const canvas = window.app!.canvas
                return canvas.visible_nodes.some(
                  (node) => node.id === headerless,
                )
              }, headerless),
            { message: 'the canvas culls the node body below the viewport' },
          )
          .toBe(false)
        expect(await overlayPixelAt(comfyPage, headerless, 'frameTop')).toBe(
          CLEAR_PIXEL,
        )
      })
    })

    test('a collapsed node hides its footer too', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
      await fitToViewInstant(comfyPage)
      const { painter, subgraph } = await comfyPage.page.evaluate(() => {
        const graph = window.app!.graph
        const subgraphNode = graph.nodes.find((node) => node.isSubgraphNode())!
        const painterNode = window.LiteGraph!.createNode('EmptyLatentImage')!
        painterNode.pos = [
          subgraphNode.pos[0] + subgraphNode.size[0] + 40,
          subgraphNode.pos[1],
        ]
        graph.add(painterNode)
        return { painter: painterNode.id, subgraph: subgraphNode.id }
      })
      const subgraphNode = new VueNodeFixture(
        comfyPage.vueNodes.getNodeLocator(String(subgraph)),
      )
      await subgraphNode.toggleCollapse()
      await expect(
        comfyPage.page.getByTestId(`node-body-${subgraph}`),
      ).toBeHidden()
      await subgraphNode.select()
      await paintCovering(comfyPage, painter, subgraph)

      await expect
        .poll(() => overlayPixelAt(comfyPage, subgraph, 'beside'))
        .toBe(FOREGROUND_MARKER)
      expect(await overlayPixelAt(comfyPage, subgraph, 'corner')).toBe(
        CLEAR_PIXEL,
      )
    })

    for (const { radius, where, expected } of [
      { radius: '-4px', where: 'frameCorner', expected: CLEAR_PIXEL },
      { radius: '50%', where: 'frameInset', expected: FOREGROUND_MARKER },
    ] as const) {
      test.describe(`with a ${radius} theme node radius`, () => {
        test.use({
          initialSettings: {
            'Comfy.CustomColorPalettes': {
              radius_preset: {
                id: 'radius_preset',
                name: 'Custom radius',
                colors: {
                  node_slot: {},
                  litegraph_base: {},
                  comfy_base: {},
                  theme: { 'node-radius': radius },
                },
              },
            },
          },
        })

        test('masks the frame with that radius', async ({ comfyPage }) => {
          await comfyPage.settings.setSetting(
            'Comfy.ColorPalette',
            'radius_preset',
          )
          await expect
            .poll(
              () =>
                comfyPage.page.evaluate(() =>
                  getComputedStyle(document.documentElement).getPropertyValue(
                    '--node-radius',
                  ),
                ),
              { message: 'the custom palette sets the node radius' },
            )
            .toBe(radius)
          const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
          const target = await nodeIdOfType(comfyPage, 'KSampler')
          await (
            await comfyPage.vueNodes.getFixtureByTitle('KSampler')
          ).select()
          await paintCovering(comfyPage, painter, target)

          await expect
            .poll(() => overlayPixelAt(comfyPage, target, 'beside'))
            .toBe(FOREGROUND_MARKER)
          expect(await overlayPixelAt(comfyPage, target, where)).toBe(expected)
          expect(await overlayPixelAt(comfyPage, target, 'center')).toBe(
            CLEAR_PIXEL,
          )
        })
      })
    }

    test('a hook that returns a rejected promise is reported once and stops running', async ({
      comfyPage,
    }) => {
      const rejecting = await nodeIdOfType(comfyPage, 'KSampler')
      using consoleErrors = collectConsoleErrors(comfyPage.page)
      await comfyPage.page.evaluate((rejecting) => {
        Object.assign(window.app!.graph.getNodeById(rejecting)!, {
          onDrawForeground: async (ctx: CanvasRenderingContext2D) => {
            const { dataset } = ctx.canvas
            dataset.rejectingHookCalls = String(
              Number(dataset.rejectingHookCalls ?? 0) + 1,
            )
            throw new Error('async foreground hook failure')
          },
        })
        window.app!.canvas.setDirty(true, true)
      }, rejecting)
      const rejectingHookCalls = () =>
        comfyPage.page.evaluate(
          () => window.app!.canvas.overlayCanvas!.dataset.rejectingHookCalls,
        )

      await expect.poll(rejectingHookCalls).toBe('1')
      await expect
        .poll(() =>
          consoleErrors.errors.filter((error) =>
            error.startsWith(
              `${REPORTED_ERROR_PREFIX}error_rendering_node_foreground`,
            ),
          ),
        )
        .toHaveLength(1)
      await comfyPage.page.evaluate(() =>
        window.app!.canvas.setDirty(true, true),
      )
      await comfyPage.nextFrame()
      await comfyPage.nextFrame()
      expect(await rejectingHookCalls()).toBe('1')
    })

    test('a hook that calls ctx.reset() keeps the overlay, is reported once and stops running', async ({
      comfyPage,
    }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      const resetting = await nodeIdOfType(comfyPage, 'KSampler')
      await (
        await comfyPage.vueNodes.getFixtureByTitle('Empty Latent Image')
      ).select()
      await (await comfyPage.vueNodes.getFixtureByTitle('KSampler')).select()
      await paintMarkers(comfyPage, painter, resetting)
      using consoleErrors = collectConsoleErrors(comfyPage.page)
      await comfyPage.page.evaluate((resetting) => {
        const paintedPixels = (ctx: CanvasRenderingContext2D) => {
          const { data } = ctx.getImageData(
            0,
            0,
            ctx.canvas.width,
            ctx.canvas.height,
          )
          return data.filter((_, index) => index % 4 === 3 && data[index] > 0)
            .length
        }
        window.app!.graph.getNodeById(resetting)!.onDrawForeground = (ctx) => {
          const { dataset } = ctx.canvas
          dataset.resettingHookCalls = String(
            Number(dataset.resettingHookCalls ?? 0) + 1,
          )
          dataset.paintedBeforeReset = String(paintedPixels(ctx))
          ctx.reset()
          dataset.paintedAfterReset = String(paintedPixels(ctx))
        }
        window.app!.canvas.setDirty(true, true)
      }, resetting)
      const dataset = () =>
        comfyPage.page.evaluate(() =>
          Object.fromEntries(
            Object.entries(window.app!.canvas.overlayCanvas!.dataset),
          ),
        )

      await expect
        .poll(async () => (await dataset()).resettingHookCalls)
        .toBe('1')
      const { paintedBeforeReset, paintedAfterReset } = await dataset()
      expect(Number(paintedBeforeReset)).toBeGreaterThan(0)
      expect(paintedAfterReset).toBe(paintedBeforeReset)

      await comfyPage.page.evaluate(() =>
        window.app!.canvas.setDirty(true, true),
      )
      await expect
        .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
        .toBe(FOREGROUND_MARKER)
      expect((await dataset()).resettingHookCalls).toBe('1')
      expect(
        consoleErrors.errors.filter((error) =>
          error.startsWith(
            `${REPORTED_ERROR_PREFIX}error_rendering_node_foreground`,
          ),
        ),
      ).toHaveLength(1)
    })

    test('a throwing hook that unbalances save and restore does not stop other nodes drawing', async ({
      comfyPage,
    }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      const broken = await nodeIdOfType(comfyPage, 'KSampler')
      await (await comfyPage.vueNodes.getFixtureByTitle('KSampler')).select()
      await (
        await comfyPage.vueNodes.getFixtureByTitle('Empty Latent Image')
      ).select()
      await paintMarkers(comfyPage, painter, broken)
      using consoleErrors = collectConsoleErrors(comfyPage.page)
      await comfyPage.page.evaluate(
        ({ painter, broken }) => {
          const graph = window.app!.graph
          const healthy = graph.getNodeById(painter)!
          const paint = healthy.onDrawForeground!
          healthy.onDrawForeground = function (ctx, canvas, element) {
            paint.call(this, ctx, canvas, element)
            const { dataset } = ctx.canvas
            dataset.healthyFrames = `${dataset.healthyFrames ?? ''} ${canvas.frame}`
          }
          graph.getNodeById(broken)!.onDrawForeground = (ctx, canvas) => {
            const { dataset } = ctx.canvas
            dataset.brokenHookCalls = String(
              Number(dataset.brokenHookCalls ?? 0) + 1,
            )
            dataset.brokenFrame = String(canvas.frame)
            ctx.fillStyle = '#f00'
            ctx.fillRect(0, 0, 20, 20)
            ctx.restore()
            ctx.restore()
            ctx.restore()
            ctx.translate(10_000, 10_000)
            ctx.save()
            ctx.save()
            throw new Error('foreground hook failure')
          }
          window.app!.canvas.setDirty(true, true)
        },
        { painter, broken },
      )
      const brokenHookCalls = () =>
        comfyPage.page.evaluate(
          () => window.app!.canvas.overlayCanvas!.dataset.brokenHookCalls,
        )

      await test.step('the healthy node still draws in the same frame', async () => {
        await expect.poll(brokenHookCalls).toBe('1')
        const { brokenFrame, healthyFrames } = await comfyPage.page.evaluate(
          () => {
            const { dataset } = window.app!.canvas.overlayCanvas!
            return {
              brokenFrame: dataset.brokenFrame,
              healthyFrames: (dataset.healthyFrames ?? '').trim().split(' '),
            }
          },
        )
        expect(healthyFrames).toContain(brokenFrame)
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe(FOREGROUND_MARKER)
      })

      await test.step('the next frame clears what the failed hook drew', async () => {
        await expect
          .poll(() => overlayPixelAt(comfyPage, broken, 'corner'))
          .toBe(CLEAR_PIXEL)
      })

      await test.step('later frames clear the whole overlay without rerunning the failed hook', async () => {
        await comfyPage.page.evaluate((painter) => {
          window.app!.graph.getNodeById(painter)!.onDrawForeground = undefined
          window.app!.canvas.setDirty(true, true)
        }, painter)
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe(CLEAR_PIXEL)
        expect(await brokenHookCalls()).toBe('1')
        expect(
          consoleErrors.errors.filter((error) =>
            error.startsWith(
              `${REPORTED_ERROR_PREFIX}error_rendering_node_foreground`,
            ),
          ),
        ).toHaveLength(1)
        expect(await overlayPixelAt(comfyPage, broken, 'corner')).toBe(
          CLEAR_PIXEL,
        )
      })
    })
  },
)
