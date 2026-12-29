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
} from '@e2e/fixtures/utils/nodeForeground'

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
      await (await comfyPage.vueNodes.getFixtureByTitle('KSampler')).select()
      await paintCovering(comfyPage, painter, target)

      await test.step('the rounded corner outside the frame keeps the marker', async () => {
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'frameCorner'))
          .toBe(FOREGROUND_MARKER)
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'titleBand'))
          .toBe(CLEAR_PIXEL)
      })

      await test.step('a headerless node still hides its title band', async () => {
        await comfyPage.page.evaluate((target) => {
          Object.assign(window.app!.graph.getNodeById(target)!.constructor, {
            title_mode: window.LiteGraph!.NO_TITLE,
          })
          window.app!.canvas.setDirty(true, true)
        }, target)
        await expect
          .poll(
            () =>
              comfyPage.page.evaluate((target) => {
                const node = window.app!.graph.getNodeById(target)!
                return node.boundingRect[1] - node.pos[1]
              }, target),
            { message: 'the node is measured without a title' },
          )
          .toBe(0)
        expect(await overlayPixelAt(comfyPage, target, 'titleBand')).toBe(
          CLEAR_PIXEL,
        )
        expect(await overlayPixelAt(comfyPage, target, 'center')).toBe(
          CLEAR_PIXEL,
        )
      })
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
      await comfyPage.page.evaluate((broken) => {
        window.app!.graph.getNodeById(broken)!.onDrawForeground = (ctx) => {
          const { dataset } = ctx.canvas
          dataset.brokenHookCalls = String(
            Number(dataset.brokenHookCalls ?? 0) + 1,
          )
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
      }, broken)
      const brokenHookCalls = () =>
        comfyPage.page.evaluate(
          () => window.app!.canvas.overlayCanvas!.dataset.brokenHookCalls,
        )

      await test.step('the healthy node still draws', async () => {
        await expect.poll(brokenHookCalls).toBe('1')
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
