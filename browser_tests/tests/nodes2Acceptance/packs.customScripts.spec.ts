import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import {
  MAGENTA,
  PACK_RENDERERS,
  PACK_TAGS,
  RED,
  addPackNode,
  countColor,
  dispatchExecuted,
  errorOutlinePixels,
  expectPackLoaded,
  keepMixlabOffNodeDrawHooks,
  UPSTREAM_PATCHES_APPLIED,
  paddedNodeRect,
  showEmptyGraphAtZoomOne,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { countColorInImage } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a2'
import {
  MISSING_PRESET,
  addPresetTextWithMissingPreset,
  exportWorkflowPng,
  queueAndOpenErrors,
  textAreaOf,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.customScripts'

const MATH_EXPRESSION = 'MathExpression|pysssss'
const MISSING_PRESET_MESSAGE = `Preset text '${MISSING_PRESET}' not found. Please fix this and queue again.`
const PREPARE_FAILED = 'failed while the workflow was being prepared'
const DODGER_BLUE = [30, 144, 255] as const
const MATH_RESULT = 987654321

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `ComfyUI-Custom-Scripts on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await expectPackLoaded(comfyPage, 'ComfyUI-Custom-Scripts')
        await keepMixlabOffNodeDrawHooks(comfyPage)
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Workflow Image export (PNG) contains the nodes of the graph', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(
          comfyPage,
          'EmptyLatentImage',
          [200, 200],
          [400, 200],
        )
        await comfyPage.page.evaluate((nodeId) => {
          window.app!.graph.getNodeById(nodeId)!.bgcolor = '#ff00ff'
          window.app!.canvas.setDirty(true, true)
        }, id)
        await comfyPage.nextFrame()

        const png = await exportWorkflowPng(comfyPage)

        expect(
          ['tEXtworkflow', 'iTXtworkflow'].some((chunk) =>
            png.includes(Buffer.from(chunk)),
          ),
          'workflow embedded in the PNG',
        ).toBe(true)
        expect(
          await countColorInImage(comfyPage, png, MAGENTA),
          'node body pixels in the exported image',
        ).toBeGreaterThan(20_000)
      })

      test('Math Expression shows its result (run output delivered by an `executed` message)', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(
          comfyPage,
          MATH_EXPRESSION,
          [200, 200],
          [400, 200],
        )
        const area = await paddedNodeRect(comfyPage, id)
        const blueBefore = await countColor(comfyPage, area, DODGER_BLUE)

        await dispatchExecuted(comfyPage, id, { value: [MATH_RESULT] })

        await expect
          .poll(
            async () =>
              (await countColor(comfyPage, area, DODGER_BLUE)) - blueBefore,
            { message: 'result readout visible on the node' },
          )
          .toBeGreaterThan(60)
      })

      test('Autocomplete offers words while typing in a prompt box', async ({
        comfyPage,
      }) => {
        const id = await addPackNode(
          comfyPage,
          'CLIPTextEncode',
          [200, 200],
          [400, 200],
        )
        const textArea = await textAreaOf(comfyPage, id)
        await textArea.click()
        await comfyPage.page.keyboard.type('embed')

        await expect(
          comfyPage.page
            .locator('.pysssss-autocomplete')
            .or(
              comfyPage.page.getByRole('listbox', {
                name: 'Prompt suggestions',
              }),
            )
            .filter({ hasText: 'embedding:' }),
        ).toBeVisible()
      })

      if (UPSTREAM_PATCHES_APPLIED)
        test('Preset Text missing its preset at queue time shows the node error and an Errors panel entry', async ({
          comfyPage,
        }) => {
          await comfyPage.settings.setSetting(
            'Comfy.RightSidePanel.ShowErrorsTab',
            true,
          )
          const { presetId, encodeId } =
            await addPresetTextWithMissingPreset(comfyPage)
          async function presetRed() {
            const area = await paddedNodeRect(comfyPage, presetId)
            return countColor(comfyPage, area, RED)
          }
          const ringBefore = await errorOutlinePixels(comfyPage, presetId)
          const redBefore = await presetRed()

          const errorsPanel = await queueAndOpenErrors(comfyPage)
          await expect(
            errorsPanel,
            'the Errors panel lists the failed Preset Text',
          ).toContainText(PREPARE_FAILED)
          await comfyPage.menu.propertiesPanel.close()

          if (comfyPage.isVueNodes) {
            await expect(
              comfyPage.vueNodes.getNodeLocator(presetId),
            ).toHaveAttribute('data-error', 'error')
            await expect(
              comfyPage.vueNodes.getNodeLocator(encodeId),
            ).not.toHaveAttribute('data-error')
            return
          }
          expect(ringBefore, 'no error ring before queueing').toBeLessThan(200)
          await expect
            .poll(
              async () =>
                (await errorOutlinePixels(comfyPage, presetId)) - ringBefore,
              {
                message: 'error ring around the Preset Text node',
              },
            )
            .toBeGreaterThan(2_000)
          expect(
            await errorOutlinePixels(comfyPage, encodeId),
            'no error ring around the CLIP Text Encode node without an error',
          ).toBeLessThan(200)
          await expect
            .poll(async () => (await presetRed()) - redBefore, {
              message: "the pack's red mark on the Preset Text node",
            })
            .toBeGreaterThan(2_400)
        })

      if (UPSTREAM_PATCHES_APPLIED)
        test("Preset Text's missing-preset message reaches the Errors panel when Use Everywhere passes it on", async ({
          comfyPage,
        }) => {
          await comfyPage.settings.setSetting(
            'Comfy.RightSidePanel.ShowErrorsTab',
            true,
          )
          await addPresetTextWithMissingPreset(comfyPage)

          await expect(await queueAndOpenErrors(comfyPage)).toContainText(
            MISSING_PRESET_MESSAGE,
          )
        })
    },
  )
}
