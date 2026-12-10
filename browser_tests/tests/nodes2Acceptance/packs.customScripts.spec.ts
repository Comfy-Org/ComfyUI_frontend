import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  MAGENTA,
  PACK_RENDERERS,
  PACK_TAGS,
  RED,
  addPackNode,
  countColour,
  dispatchExecuted,
  expectPackLoaded,
  keepMixlabOffNodeDrawHooks,
  nodeScreenRect,
  padRect,
  showEmptyGraphAtZoomOne
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { countColourInImage } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a2'
import {
  exportWorkflowPng,
  textAreaOf
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.customScripts'
import { TestIds } from '@e2e/fixtures/selectors'

const MATH_EXPRESSION = 'MathExpression|pysssss'
const PRESET_TEXT = 'PresetText|pysssss'
const MISSING_PRESET_MESSAGE =
  "Preset text 'n2a missing preset' not found. Please fix this and queue again."
const NODE_ERROR_RED = [238, 0, 0] as const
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
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          'EmptyLatentImage',
          [200, 200],
          [400, 200]
        )
        await comfyPage.page.evaluate((nodeId) => {
          window.app!.graph.getNodeById(nodeId)!.bgcolor = '#ff00ff'
          window.app!.canvas.setDirty(true, true)
        }, id)
        await comfyPage.nextFrame()

        const png = await exportWorkflowPng(comfyPage)

        expect(
          png.includes(Buffer.from('tEXtworkflow')),
          'workflow embedded in the PNG'
        ).toBe(true)
        expect(
          await countColourInImage(comfyPage, png, MAGENTA),
          'node body pixels in the exported image'
        ).toBeGreaterThan(20_000)
      })

      test('Math Expression shows its result (run output delivered by an `executed` message)', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          MATH_EXPRESSION,
          [200, 200],
          [400, 200]
        )
        const area = padRect(await nodeScreenRect(comfyPage, id), 4)
        const blueBefore = await countColour(comfyPage, area, DODGER_BLUE)

        await dispatchExecuted(comfyPage, id, { value: [MATH_RESULT] })

        await expect
          .poll(
            async () =>
              (await countColour(comfyPage, area, DODGER_BLUE)) - blueBefore,
            { message: 'result readout visible on the node' }
          )
          .toBeGreaterThan(60)
      })

      test('Autocomplete offers words while typing in a prompt box', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          'CLIPTextEncode',
          [200, 200],
          [400, 200]
        )
        const textArea = await textAreaOf(comfyPage, id)
        await textArea.click()
        await comfyPage.page.keyboard.type('embed')

        await expect(
          comfyPage.page
            .locator('.pysssss-autocomplete')
            .or(
              comfyPage.page.getByRole('listbox', {
                name: 'Prompt suggestions'
              })
            )
            .filter({ hasText: 'embedding:' })
        ).toBeVisible()
      })

      test('Preset Text missing its preset at queue time shows the node error and the message in the Errors panel', async ({
        comfyPage
      }) => {
        await comfyPage.settings.setSetting(
          'Comfy.RightSidePanel.ShowErrorsTab',
          true
        )
        const presetId = await addPackNode(
          comfyPage,
          PRESET_TEXT,
          [100, 200],
          [260, 90]
        )
        const encodeId = await addPackNode(
          comfyPage,
          'CLIPTextEncode',
          [500, 200],
          [400, 200]
        )
        await comfyPage.page.evaluate(
          ({ presetId, encodeId }) => {
            const graph = window.app!.graph
            const preset = graph.getNodeById(presetId)!
            const encode = graph.getNodeById(encodeId)!
            preset.connect(0, encode, encode.findInputSlot('text'))
            preset.widgets![0].value = 'n2a missing preset'
            window.app!.canvas.setDirty(true, true)
          },
          { presetId, encodeId }
        )
        await comfyPage.nextFrame()
        const area = padRect(await nodeScreenRect(comfyPage, presetId), 4)
        const ringBand = padRect(area, 16)
        const ringPixels = async () =>
          (await countColour(comfyPage, ringBand, NODE_ERROR_RED)) -
          (await countColour(comfyPage, area, NODE_ERROR_RED))
        const ringBefore = await ringPixels()
        const redBefore = await countColour(comfyPage, area, RED)

        await comfyPage.command.executeCommand('Comfy.QueuePrompt')

        const overlay = comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
        await overlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()
        await expect(
          comfyPage.page.getByTestId(TestIds.propertiesPanel.root),
          "the Errors panel shows the pack's message"
        ).toContainText(MISSING_PRESET_MESSAGE)

        if (comfyPage.isVueNodes) {
          await expect(
            comfyPage.vueNodes.getNodeLocator(String(presetId))
          ).toHaveAttribute('data-error', 'error')
          return
        }
        await expect
          .poll(async () => (await ringPixels()) - ringBefore, {
            message: 'error ring around the Preset Text node'
          })
          .toBeGreaterThan(2_000)
        await expect
          .poll(
            async () => (await countColour(comfyPage, area, RED)) - redBefore,
            { message: "the pack's red mark on the Preset Text node" }
          )
          .toBeGreaterThan(2_400)
      })
    }
  )
}
