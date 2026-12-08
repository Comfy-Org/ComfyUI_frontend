import { LinkRenderType } from '@comfyorg/graph-model/globalEnums'

import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test } from '@e2e/fixtures/linkRenderFixture'

for (const renderer of ['classic', 'vue'] as const) {
  test.describe(
    `Droopy links and link lights (${renderer} nodes)`,
    { tag: renderer === 'vue' ? ['@canvas', '@vue-nodes'] : ['@canvas'] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow('default')
      })

      test('hangs links like ropes that follow a moved node', async ({
        comfyPage,
        linkRender
      }) => {
        const latentLink = {
          sourceTitle: 'Empty Latent Image',
          targetTitle: 'KSampler',
          inputName: 'latent_image'
        }
        const tautMidpoint = await linkRender.midpointY(latentLink)

        await test.step('Set Link Render Mode to Droopy', async () => {
          await comfyPage.settings.setSetting(
            'Comfy.LinkRenderMode',
            LinkRenderType.DROOPY_LINK
          )
          await expect(async () => {
            const sag = (await linkRender.midpointY(latentLink)) - tautMidpoint
            expect(sag).toBeGreaterThan(20)
            expect(sag).toBeLessThan(60)
          }).toPass({ timeout: 5000 })
        })

        await test.step('Drag the Empty Latent Image node down', async () => {
          const [emptyLatent] =
            await comfyPage.nodeOps.getNodeRefsByTitle('Empty Latent Image')
          await emptyLatent.dragBy({ x: 0, y: 100 })
          await expect
            .poll(() => linkRender.midpointY(latentLink), {
              message:
                'a taut link would drop by half the drag, and the rope hangs lower still'
            })
            .toBeGreaterThan(tautMidpoint + 60)
        })
      })

      test('strings twinkling lights along the links', async ({
        comfyPage,
        linkRender
      }) => {
        await test.step('Turn on Festive link lights', async () => {
          await comfyPage.settings.setSetting('Comfy.Graph.LinkLights', true)
          await expect(linkRender.lightsLayer).toBeVisible()
          await expect.poll(() => linkRender.lightsPicture()).not.toBe(0)
        })

        await test.step('Watch the bulbs twinkle', async () => {
          const firstPicture = await linkRender.lightsPicture()
          await expect
            .poll(() => linkRender.lightsPicture())
            .not.toBe(firstPicture)
        })

        await test.step('Set Link Render Mode to Hidden', async () => {
          await comfyPage.settings.setSetting(
            'Comfy.LinkRenderMode',
            LinkRenderType.HIDDEN_LINK
          )
          await expect.poll(() => linkRender.lightsPicture()).toBe(0)
        })

        await test.step('Turn off Festive link lights', async () => {
          await comfyPage.settings.setSetting('Comfy.Graph.LinkLights', false)
          await expect(linkRender.lightsLayer).toBeHidden()
        })
      })
    }
  )
}
