import { readFile } from 'node:fs/promises'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  MAGENTA,
  PACK_RENDERERS,
  PACK_TAGS,
  addPackNode,
  countColour,
  dispatchExecuted,
  nodeScreenRect,
  padRect,
  showEmptyGraphAtZoomOne
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { countColourInImage } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a2'

const MATH_EXPRESSION_COMPAT = 'MathExpression|pysssss (Compat)'
const PRESET_TEXT = 'PresetText|pysssss'
const DODGER_BLUE = [30, 144, 255] as const
const MATH_RESULT = 987654321

async function exportWorkflowPng(comfyPage: ComfyPage) {
  const { page } = comfyPage
  const entry = (label: string) =>
    page
      .locator('.litecontextmenu .litemenu-entry')
      .filter({ hasText: new RegExp(`^${label}$`) })
  await comfyPage.canvasOps.rightClick(750, 160)
  await entry('Workflow Image').click()
  await entry('Export').click()
  const download = page.waitForEvent('download')
  await entry('png').click()
  if (comfyPage.isVueNodes)
    await comfyPage.nodeOps.fillPromptDialog('workflow-image.png')
  return readFile(await (await download).path())
}

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `ComfyUI-Custom-Scripts compatibility nodes on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Math Expression (Compat) shows its result (run output delivered by an `executed` message)', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          MATH_EXPRESSION_COMPAT,
          [200, 200],
          [400, 200]
        )
        const area = padRect(await nodeScreenRect(comfyPage, id), 4)
        const blueBefore = await countColour(comfyPage, area, DODGER_BLUE)

        await dispatchExecuted(comfyPage, id, { value: [MATH_RESULT] })

        if (comfyPage.isVueNodes) {
          await expect(
            comfyPage.vueNodes.getNodeLocator(id).getByText(String(MATH_RESULT))
          ).toBeVisible()
        } else {
          await expect
            .poll(
              async () =>
                (await countColour(comfyPage, area, DODGER_BLUE)) - blueBefore,
              { message: 'result readout visible on the node' }
            )
            .toBeGreaterThan(60)
        }
      })
    }
  )

  test.describe(
    `ComfyUI-Custom-Scripts patched upstream on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Workflow Image export (PNG) embeds the workflow and contains the nodes of the graph', async ({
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
          png.includes(Buffer.from('tEXtworkflow')) ||
            png.includes(Buffer.from('iTXtworkflow')),
          'workflow embedded in the PNG'
        ).toBe(true)
        expect(
          await countColourInImage(comfyPage, png, MAGENTA),
          'node body pixels in the exported image'
        ).toBeGreaterThan(20_000)
      })

      test('Preset Text keeps its missing-preset colour out of the saved workflow', async ({
        comfyPage
      }) => {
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
        const colours = await comfyPage.page.evaluate(
          async ({ presetId, encodeId }) => {
            const graph = window.app!.graph
            const preset = graph.getNodeById(presetId)!
            const encode = graph.getNodeById(encodeId)!
            preset.connect(0, encode, encode.findInputSlot('text'))
            preset.widgets![0].value = 'n2a missing preset'
            await window.app!.graphToPrompt().catch(() => undefined)
            const live = preset.bgcolor
            const saved = graph
              .serialize()
              .nodes.find((node) => node.id === presetId)?.bgcolor
            return { live, saved }
          },
          { presetId, encodeId }
        )

        expect(colours).toEqual({
          live: comfyPage.isVueNodes ? 'red' : undefined,
          saved: undefined
        })
      })
    }
  )
}
