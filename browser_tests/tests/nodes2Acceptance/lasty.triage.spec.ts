import type { NodeId } from '@comfyorg/graph-model/nodeId'

import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { COMPAT_PACK_INSTALLED } from '@e2e/fixtures/helpers/nodes2AcceptanceCompat'
import type { ClientRect } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  PACK_RENDERERS,
  PACK_TAGS,
  RED,
  addPackNode,
  countColour,
  expectPackLoaded,
  graphToClient,
  keepMixlabOffNodeDrawHooks,
  legacyWidgetPoint,
  nodeScreenRect,
  nodeValue,
  padRect,
  redrawCanvas,
  showEmptyGraphAtZoomOne,
  uploadSolidImage,
  widgetState
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  contains,
  panCanvasBy
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a2'
import { SPEECH_SETTING } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.alekpet'
import { zonePixels } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.impact'
import { TestIds } from '@e2e/fixtures/selectors'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

const EDGE_TOLERANCE = 4
const BLANK_STRIP_MAX = 40
const PREVIEW_PIXELS = 10_000
const ZONE_PIXELS = 2_000
const PAN_X = 200
const SETTLE_FRAMES = 3
const CHIP_CLICKS = 5

const MAGIC_LORA = 'Magic LoRA Loader'
const MAGIC_LORA_ROW = 'lora_1'
const YUE = 'YuEMusicGenerator'
const OMNIVOICE_BUILDER = 'OmniVoiceInstructionBuilderNode'
const MODEL_TRAINING = 'UnifiedModelTrainingNode'
const TRAINING_DASHBOARD = 'tts_training_dashboard'
const MIXLAB_COLOR = 'Color'
const MTB_COLORED_IMAGE = 'Colored Image (mtb)'
const MTB_PICKED_COLOUR = '#00ff00'
const TTN_MENU = '🌏 tinyterraNodes'
const TTN_LOADER = 'ttN pipeLoader_v2'
const TTN_SAMPLER = 'ttN pipeKSampler_v2'
const MASK_RECT_X_PERCENT = 25
const MASK_RECT_WIDTH_PERCENT = 50
const WAS_POWER_LORA = 'WASPowerLoraLoader'

const FILL_PREVIEW_NODES = [
  {
    type: 'FL_ImageOverlay',
    links: { base_image: 'IMAGE', overlay_image: 'IMAGE', mask: 'MASK' },
    widgets: { show_preview: true }
  },
  {
    type: 'FL_ImageReplace',
    links: { images: 'IMAGE', replacement: 'IMAGE' },
    widgets: { show_preview: true }
  },
  {
    type: 'FL_DepthBlur',
    links: { image: 'IMAGE', depth_map: 'IMAGE' },
    widgets: { show_preview: true }
  },
  {
    type: 'FL_PasteOnCanvas',
    links: { image: 'IMAGE' },
    widgets: { show_preview: true, use_full_mask: true }
  }
] as const

const bottomOf = (rect: ClientRect) => rect.y + rect.height

/** Sets widget values and runs each widget's callback, as a widget edit would. */
async function setWidgetValues(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  values: Readonly<Record<string, boolean | number>>
) {
  await comfyPage.page.evaluate(
    ({ nodeId, values }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      for (const [name, value] of Object.entries(values)) {
        const widget = node.widgets!.find((w) => w.name === name)!
        widget.value = value
        widget.callback?.(value)
      }
      window.app!.canvas.setDirty(true, true)
    },
    { nodeId, values }
  )
  await comfyPage.nextFrame()
}

/** Waits a few rendered frames so rAF-driven layout from the pack has run. */
async function settleFrames(comfyPage: ComfyPage) {
  for (let frame = 0; frame < SETTLE_FRAMES; frame++)
    await comfyPage.nextFrame()
}

function legacyCanvas(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  widgetName: string
) {
  return comfyPage.vueNodes
    .getNodeLocator(nodeId)
    .locator(`[data-widget-name="${widgetName}"]`)
    .getByTestId(TestIds.widgets.legacyCanvas)
}

/** Opens a node's menu from its title: the Vue node menu on Nodes 2.0, the canvas menu on classic. */
async function openNodeMenu(comfyPage: ComfyPage, nodeId: NodeId) {
  if (comfyPage.isVueNodes) {
    await comfyPage.contextMenu.openForVueNode(
      comfyPage.vueNodes.getNodeLocator(nodeId).getByTestId('node-title')
    )
    return
  }
  const rect = await nodeScreenRect(comfyPage, nodeId)
  await comfyPage.canvasOps.rightClick(rect.x + rect.width / 2, rect.y + 12)
}

/** Drags a node's bottom-right corner by (dx, dy) screen pixels. */
async function resizeNodeBy(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  dx: number,
  dy: number
) {
  if (comfyPage.isVueNodes) {
    await new VueNodeFixture(
      comfyPage.vueNodes.getNodeLocator(nodeId)
    ).resizeFromCorner('SE', dx, dy)
    await comfyPage.nextFrame()
    return
  }
  const rect = await nodeScreenRect(comfyPage, nodeId)
  const corner = { x: rect.x + rect.width - 2, y: bottomOf(rect) - 1 }
  await comfyPage.canvasOps.dragAndDrop(corner, {
    x: corner.x + dx,
    y: corner.y + dy
  })
}

/** Adds a Magic LoRA Loader row through the pack's own `addNewLoraWidget`, as its Add Lora chooser does. */
async function addMagicLoraRow(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  lora: string
) {
  await comfyPage.page.evaluate(
    ({ nodeId, lora }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      const addRow: unknown = Reflect.get(node, 'addNewLoraWidget')
      if (typeof addRow !== 'function')
        throw new Error('Magic LoRA Loader has no addNewLoraWidget')
      addRow.call(node, lora)
      node.setSize([
        node.size[0],
        Math.max(node.size[1], node.computeSize()[1])
      ])
      window.app!.canvas.setDirty(true, true)
    },
    { nodeId, lora }
  )
  await comfyPage.nextFrame()
}

/** Loads `filename` into `loadId` and links its outputs to `targetId`'s inputs. */
async function wireLoadImage(
  comfyPage: ComfyPage,
  loadId: NodeId,
  filename: string,
  targetId: NodeId,
  links: Readonly<Record<string, string>>
) {
  await comfyPage.page.evaluate(
    ({ loadId, filename, targetId, links }) => {
      const graph = window.app!.graph
      const load = graph.getNodeById(loadId)!
      const target = graph.getNodeById(targetId)!
      load.widgets!.find((widget) => widget.name === 'image')!.value = filename
      for (const [input, output] of Object.entries(links))
        load.connect(output, target, input)
      window.app!.canvas.setDirty(true, true)
    },
    { loadId, filename, targetId, links }
  )
  await comfyPage.nextFrame()
}

async function redPixelsInNode(comfyPage: ComfyPage, nodeId: NodeId) {
  return countColour(comfyPage, await nodeScreenRect(comfyPage, nodeId), RED)
}

const PRISTINE_RENDERERS = PACK_RENDERERS.filter(
  (renderer) => !(COMPAT_PACK_INSTALLED && renderer.name === 'Nodes 2.0')
)

for (const renderer of PRISTINE_RENDERERS) {
  test.describe(
    `last_y triage on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@lasty-triage', '@node', ...renderer.tags] },
    () => {
      test.describe('CRT-Nodes', () => {
        test.beforeEach(async ({ comfyPage }) => {
          await expectPackLoaded(comfyPage, 'CRT-Nodes')
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        test('CRT Magic LoRA Loader: right-clicking a LoRA row offers Move Up', async ({
          comfyPage
        }) => {
          const id = await addPackNode(
            comfyPage,
            MAGIC_LORA,
            [150, 60],
            [520, 420]
          )
          await addMagicLoraRow(comfyPage, id, 'n2a_triage.safetensors')
          const row = await legacyWidgetPoint(
            comfyPage,
            id,
            MAGIC_LORA_ROW,
            200,
            10
          )

          await comfyPage.page.mouse.click(row.x, row.y, { button: 'right' })

          await expect(
            comfyPage.page.getByRole('menuitem', { name: /Move Up/ }).first()
          ).toBeVisible()
        })

        test('CRT YuE2 Music Generator: its panel fills the node without clipping or a blank strip', async ({
          comfyPage
        }) => {
          const id = await addPackNode(comfyPage, YUE, [100, 50])
          const panel = comfyPage.page.locator('.yue-preview-container')
          await expect(panel).toBeVisible()

          await expect(async () => {
            const node = await nodeScreenRect(comfyPage, id)
            const box = await panel.boundingBox()
            expect(box, 'panel has a box').not.toBeNull()
            expect(
              contains(padRect(node, EDGE_TOLERANCE + 10), box!),
              'panel inside the node'
            ).toBe(true)
            expect(
              bottomOf(node) - bottomOf(box!),
              'blank strip under the panel'
            ).toBeLessThan(BLANK_STRIP_MAX)
            expect(
              await panel.evaluate(
                (element) => element.scrollHeight - element.clientHeight
              ),
              'panel content cut off inside the panel'
            ).toBeLessThanOrEqual(2)
          }).toPass({ timeout: 10_000 })
        })
      })

      test.describe('ComfyUI_Custom_Nodes_AlekPet speech and recognition', () => {
        test.use({ initialLocalStorage: { [SPEECH_SETTING]: 'true' } })

        test.beforeEach(async ({ comfyPage }) => {
          await expectPackLoaded(comfyPage, 'ComfyUI_Custom_Nodes_AlekPet')
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        test('AlekPet speech and recognition CLIPTextEncode: the speech box stays inside the node before and after a 200 px pan', async ({
          comfyPage
        }) => {
          const id = await addPackNode(
            comfyPage,
            'CLIPTextEncode',
            [300, 150],
            [400, 220]
          )
          const box = comfyPage.page.locator(
            '.alekpet_extras_node_speechrecognition_box'
          )
          const expectInsideNode = (message: string) =>
            expect(async () => {
              await expect(box).toBeVisible()
              const rect = await box.boundingBox()
              expect(rect, 'speech box has a box').not.toBeNull()
              expect(
                contains(
                  padRect(await nodeScreenRect(comfyPage, id), EDGE_TOLERANCE),
                  rect!
                ),
                message
              ).toBe(true)
            }).toPass({ timeout: 10_000 })

          await expectInsideNode('speech box inside the node')

          await panCanvasBy(comfyPage, PAN_X, 0)

          await expectInsideNode('speech box inside the node after the pan')
        })
      })

      test.describe('ComfyUI_Fill-Nodes previews', () => {
        test.beforeEach(async ({ comfyPage }) => {
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await expectPackLoaded(comfyPage, 'ComfyUI_Fill-Nodes')
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        for (const { type, links, widgets } of FILL_PREVIEW_NODES) {
          test(`Fill Nodes ${type}: shows its run preview inside the node`, async ({
            comfyPage,
            comfyFiles
          }) => {
            test.slow()
            const filename = await uploadSolidImage(
              comfyPage,
              comfyFiles,
              `${type}.png`,
              RED,
              [128, 128]
            )
            const loadId = await addPackNode(
              comfyPage,
              'LoadImage',
              [-200, 160]
            )
            const id = await addPackNode(comfyPage, type, [250, 20], [420, 680])
            await setWidgetValues(comfyPage, id, widgets)
            await wireLoadImage(comfyPage, loadId, filename, id, links)
            expect(
              await redPixelsInNode(comfyPage, id),
              'no red preview before the run'
            ).toBeLessThan(PREVIEW_PIXELS)

            await comfyPage.runButton.click()

            await expect
              .poll(() => redPixelsInNode(comfyPage, id), {
                message: 'red run preview drawn inside the node',
                timeout: 90_000
              })
              .toBeGreaterThan(PREVIEW_PIXELS)
          })
        }
      })

      test.describe('TTS-Audio-Suite', () => {
        test.beforeEach(async ({ comfyPage }) => {
          await expectPackLoaded(comfyPage, 'TTS-Audio-Suite')
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        test('TTS-Audio-Suite OmniVoice Instruction Builder: the panel fits the node and tag clicks do not grow it', async ({
          comfyPage
        }) => {
          const id = await addPackNode(comfyPage, OMNIVOICE_BUILDER, [100, 40])
          const panel = comfyPage.page.locator(
            '.omnivoice-instruction-builder-panel'
          )
          await expect(panel).toBeVisible()
          await expect(async () => {
            const box = await panel.boundingBox()
            expect(box, 'panel has a box').not.toBeNull()
            expect(
              bottomOf(box!),
              'panel bottom not below the node bottom'
            ).toBeLessThanOrEqual(
              bottomOf(await nodeScreenRect(comfyPage, id)) + EDGE_TOLERANCE
            )
          }).toPass({ timeout: 10_000 })
          await settleFrames(comfyPage)
          const heightBefore = (await nodeScreenRect(comfyPage, id)).height
          const chip = panel.locator('.ovib-chip:not(.is-disabled)').first()

          for (let click = 0; click < CHIP_CLICKS; click++) await chip.click()
          await settleFrames(comfyPage)

          expect(
            (await nodeScreenRect(comfyPage, id)).height,
            `node height after ${CHIP_CLICKS} tag clicks`
          ).toBeLessThanOrEqual(heightBefore + 2)
        })

        test('TTS-Audio-Suite Unified Model Training: the dashboard canvas gets the height it asks for', async ({
          comfyPage
        }) => {
          const id = await addPackNode(comfyPage, MODEL_TRAINING, [100, 40])
          const requested = await comfyPage.page.evaluate(
            ({ nodeId, name }) => {
              const node = window.app!.graph.getNodeById(nodeId)!
              const widget = node.widgets!.find((w) => w.name === name)!
              return widget.computeSize!(node.size[0])[1]
            },
            { nodeId: id, name: TRAINING_DASHBOARD }
          )

          if (comfyPage.isVueNodes) {
            const canvas = legacyCanvas(comfyPage, id, TRAINING_DASHBOARD)
            await expect(canvas).toBeVisible()
            await expect(async () => {
              const box = await canvas.boundingBox()
              expect(box, 'dashboard canvas has a box').not.toBeNull()
              expect(box!.height, 'dashboard canvas height').toBeGreaterThan(
                requested - EDGE_TOLERANCE
              )
              expect(
                bottomOf(box!),
                'dashboard canvas bottom inside the node'
              ).toBeLessThanOrEqual(
                bottomOf(await nodeScreenRect(comfyPage, id)) + EDGE_TOLERANCE
              )
            }).toPass({ timeout: 10_000 })
            return
          }
          await expect
            .poll(
              async () => {
                await redrawCanvas(comfyPage)
                return comfyPage.page.evaluate(
                  ({ nodeId, name }) => {
                    const node = window.app!.graph.getNodeById(nodeId)!
                    const widget = node.widgets!.find((w) => w.name === name)!
                    return node.size[1] - (widget.last_y ?? Infinity)
                  },
                  { nodeId: id, name: TRAINING_DASHBOARD }
                )
              },
              { message: 'room below the dashboard row' }
            )
            .toBeGreaterThan(requested - EDGE_TOLERANCE)
        })
      })

      test.describe('comfyui-mixlab-nodes', () => {
        test.beforeEach(async ({ comfyPage }) => {
          await expectPackLoaded(comfyPage, 'comfyui-mixlab-nodes')
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        test('Mixlab Color: its body-appended picker box sits inside the node', async ({
          comfyPage
        }) => {
          const registered = await comfyPage.page.evaluate(
            (type) => !!window.LiteGraph!.registered_node_types[type],
            MIXLAB_COLOR
          )
          expect(
            registered,
            'comfyui-mixlab-nodes registers the "Color" node type'
          ).toBe(true)
          const id = await addPackNode(
            comfyPage,
            MIXLAB_COLOR,
            [200, 150],
            [300, 200]
          )
          const pickerBox = comfyPage.page.locator('body > div').filter({
            has: comfyPage.page.locator(`.pickr, #color_picker_${id}`)
          })

          await expect(pickerBox).toBeVisible()
          await expect(async () => {
            const rect = await pickerBox.boundingBox()
            expect(rect, 'picker box has a box').not.toBeNull()
            expect(
              contains(
                padRect(await nodeScreenRect(comfyPage, id), EDGE_TOLERANCE),
                rect!
              ),
              'picker box inside the node'
            ).toBe(true)
          }).toPass({ timeout: 10_000 })
        })
      })

      test.describe('ComfyUI_tinyterraNodes', () => {
        test.beforeEach(async ({ comfyPage }) => {
          await expectPackLoaded(comfyPage, 'ComfyUI_tinyterraNodes')
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        test('tinyterra canvas menu Add Group Pipe Upscale: adds three nodes with a seed input on the second pipeKSampler', async ({
          comfyPage
        }) => {
          await expect
            .poll(
              () =>
                comfyPage.page.evaluate(
                  (content) =>
                    window
                      .app!.canvas.getCanvasMenuOptions()
                      .some((option) => option?.content === content),
                  TTN_MENU
                ),
              { message: 'tinyterra canvas menu installed' }
            )
            .toBe(true)
          const spot = await graphToClient(comfyPage, [400, 300])

          await comfyPage.canvasOps.rightClick(spot.x, spot.y)
          await comfyPage.contextMenu.clickLitegraphMenuItem(TTN_MENU)
          await comfyPage.contextMenu.clickLitegraphMenuItem('Upscaling')
          await comfyPage.contextMenu.clickLitegraphMenuItem('Pipe Upscale')

          await expect
            .poll(() =>
              comfyPage.page.evaluate(() =>
                window.app!.graph.nodes.map((node) => node.type).sort()
              )
            )
            .toEqual([TTN_LOADER, TTN_SAMPLER, TTN_SAMPLER].sort())
          await expect
            .poll(() =>
              comfyPage.page.evaluate((type) => {
                const samplers = window
                  .app!.graph.nodes.filter((node) => node.type === type)
                  .sort((a, b) => Number(a.id) - Number(b.id))
                return samplers[1]?.inputs.map((input) => input.name) ?? []
              }, TTN_SAMPLER)
            )
            .toContain('seed')
        })
      })

      test.describe('comfy_mtb', () => {
        test.beforeEach(async ({ comfyPage }) => {
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await expectPackLoaded(comfyPage, 'comfy_mtb')
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        test('mtb Colored Image: choosing a colour updates the color widget', async ({
          comfyPage
        }) => {
          const id = await addPackNode(
            comfyPage,
            MTB_COLORED_IMAGE,
            [200, 150],
            [320, 200]
          )
          const width = Number(await nodeValue(comfyPage, id, ['size', '0']))
          const swatch = await legacyWidgetPoint(
            comfyPage,
            id,
            'color',
            width / 2,
            16
          )
          const picker = comfyPage.page.locator('body > input[type="color"]')

          await comfyPage.page.mouse.click(swatch.x, swatch.y)
          await expect(picker).toHaveCount(1)
          await picker.evaluate((input: HTMLInputElement, colour) => {
            input.value = colour
            input.dispatchEvent(new Event('input', { bubbles: true }))
          }, MTB_PICKED_COLOUR)

          await expect
            .poll(() => widgetState(comfyPage, id, 'color', ['value']))
            .toBe(MTB_PICKED_COLOUR)
        })
      })

      test.describe('ComfyUI-Impact-Pack', () => {
        test.beforeEach(async ({ comfyPage }) => {
          await expectPackLoaded(comfyPage, 'ComfyUI-Impact-Pack')
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        test('Impact MaskRectArea: draws the area set by x and width and resizes without a page error', async ({
          comfyPage
        }) => {
          const id = await addPackNode(comfyPage, 'MaskRectArea', [200, 150])
          await setWidgetValues(comfyPage, id, {
            x: MASK_RECT_X_PERCENT,
            width: MASK_RECT_WIDTH_PERCENT
          })
          await expect
            .poll(() => zonePixels(comfyPage, id), {
              message: 'area zone drawn in the widget canvas'
            })
            .toBeGreaterThan(ZONE_PIXELS)
          const widthBefore = Number(
            await nodeValue(comfyPage, id, ['size', '0'])
          )
          const pageErrors: string[] = []
          comfyPage.page.on('pageerror', (error) =>
            pageErrors.push(error.message)
          )

          await resizeNodeBy(comfyPage, id, 80, 80)

          await expect
            .poll(async () =>
              Number(await nodeValue(comfyPage, id, ['size', '0']))
            )
            .toBeGreaterThan(widthBefore)
          await redrawCanvas(comfyPage)
          expect(pageErrors, 'page errors while resizing').toEqual([])
        })
      })

      test.describe('was-node-suite-comfyui', () => {
        test.beforeEach(async ({ comfyPage }) => {
          await expectPackLoaded(comfyPage, 'was-node-suite-comfyui')
          await keepMixlabOffNodeDrawHooks(comfyPage)
          await showEmptyGraphAtZoomOne(comfyPage)
        })

        test('WAS WASPowerLoraLoader: the node menu offers the header colour entry', async ({
          comfyPage
        }) => {
          const id = await addPackNode(
            comfyPage,
            WAS_POWER_LORA,
            [200, 150],
            [420, 360]
          )

          await openNodeMenu(comfyPage, id)

          await expect(
            comfyPage.page
              .getByRole('menuitem', { name: /🎨 .*Colour/ })
              .first()
          ).toBeVisible()
        })
      })
    }
  )
}
