import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import {
  CLEAR_PIXEL,
  FOREGROUND_MARKER,
  nodeIdOfType,
  overlayPixelAt,
  paintMarkers,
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

    test('a throwing hook that unbalances save and restore does not stop other nodes drawing', async ({
      comfyPage,
    }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      const broken = await nodeIdOfType(comfyPage, 'KSampler')
      await comfyPage.page.evaluate((broken) => {
        window.app!.graph.getNodeById(broken)!.onDrawForeground = (ctx) => {
          ctx.restore()
          ctx.restore()
          ctx.restore()
          ctx.translate(10_000, 10_000)
          ctx.save()
          ctx.save()
          throw new Error('foreground hook failure')
        }
      }, broken)
      await (await comfyPage.vueNodes.getFixtureByTitle('KSampler')).select()
      await (
        await comfyPage.vueNodes.getFixtureByTitle('Empty Latent Image')
      ).select()
      await paintMarkers(comfyPage, painter, broken)

      await test.step('the healthy node still draws', async () => {
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe(FOREGROUND_MARKER)
      })

      await test.step('later frames still clear the whole overlay', async () => {
        await comfyPage.page.evaluate((painter) => {
          window.app!.graph.getNodeById(painter)!.onDrawForeground = undefined
          window.app!.canvas.setDirty(true, true)
        }, painter)
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe(CLEAR_PIXEL)
      })
    })
  },
)
