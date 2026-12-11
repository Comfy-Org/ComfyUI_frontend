import type { Locator } from '@playwright/test'

import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { ClientRect } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  BLUE,
  GREEN,
  PACK_RENDERERS,
  PACK_TAGS,
  RED,
  addPackNode,
  colourCentre,
  countColour,
  legacyWidgetPoint,
  nodeScreenRect,
  showEmptyGraphAtZoomOne,
  tetrisCellSize,
  tetrisPieceCentre,
  widgetState
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  clickButtonWidget,
  nodeLocalRect
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a1'
import {
  BLACK,
  FOLDER_PANEL_GREY,
  folderRowPoint,
  folderTreeRect,
  gradientBarPoint,
  gradientBarRect,
  gradientStops
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.fillNodes'

const SUFFIX = process.env.FILL_ORIGINAL_TYPES === '1' ? '' : ' (Compat)'
const GRADIENT = `FL_GradGenerator${SUFFIX}`
const SAVE_IMAGES = `FL_SaveImages${SUFFIX}`
const BULLET_HELL = `FL_BulletHellGame${SUFFIX}`
const TETRIS = `FL_TetrisGame${SUFFIX}`

declare global {
  interface Window {
    __fillGameKeydowns?: boolean[]
    __fillGameRedraws?: { count: number }
    __fillBulletHellEnemies?: () => string | null
  }
}

const EDITOR_PADDING = 10
const PROBE_WIDGET_WIDTH = 300
const PROBE_BAR_WIDTH = PROBE_WIDGET_WIDTH - EDITOR_PADDING * 2
const BAR_MIDDLE = 20
const SWATCH_CENTRE = { x: 25, y: 72 }
const COLOR_EDITOR_TOP = 47
const SLIDERS_TOP = 50
const SLIDER_AREA_HEIGHT = 69
const SLIDER_AREA_BOTTOM = COLOR_EDITOR_TOP + SLIDERS_TOP + SLIDER_AREA_HEIGHT
const SLIDER_LEFT = 50
const SLIDER_RIGHT_MARGIN = 10
const SLIDER_HEIGHT = 20
const SLIDER_SPACING = SLIDER_AREA_HEIGHT / 3
const GREEN_CHANNEL = 1
const BLUE_CHANNEL = 2
const YELLOW = [255, 255, 0] as const
const FOLDER_ROW_HEIGHT = 20
const BULLET_HELL_FIELD = [23, 53, 554, 324] as const
const SHIP_REACH = 12
const TETRIS_BOARD = [10, 40, 204, 404] as const
const ORIGINAL_GAME_VALUES = ['reset']

const DEFAULT_STOPS = [
  { pos: 0, color: [255, 0, 0] },
  { pos: 0.5, color: [0, 255, 0] },
  { pos: 1, color: [0, 0, 255] }
]
const BLUE_STOPS = [
  { pos: 0, color: [0, 0, 255] },
  { pos: 1, color: [0, 0, 255] }
]

const REPAIR_CASES = [
  {
    rule: 'channels are clamped to 0..255',
    saved: JSON.stringify([
      { pos: 0, color: [300, -5, 0] },
      { pos: 1, color: [0, 0, 255] }
    ]),
    repaired: [
      { pos: 0, color: [255, 0, 0] },
      { pos: 1, color: [0, 0, 255] }
    ]
  },
  {
    rule: 'channels are rounded',
    saved: JSON.stringify([
      { pos: 0, color: [254.6, 0.4, 127.5] },
      { pos: 1, color: [0, 0, 255] }
    ]),
    repaired: [
      { pos: 0, color: [255, 0, 128] },
      { pos: 1, color: [0, 0, 255] }
    ]
  },
  {
    rule: 'extra channels are dropped',
    saved: JSON.stringify([
      { pos: 0, color: [255, 0, 0, 128] },
      { pos: 1, color: [0, 0, 255] }
    ]),
    repaired: [
      { pos: 0, color: [255, 0, 0] },
      { pos: 1, color: [0, 0, 255] }
    ]
  },
  {
    rule: 'stops are sorted',
    saved: JSON.stringify([
      { pos: 1, color: [0, 0, 255] },
      { pos: 0, color: [255, 0, 0] }
    ]),
    repaired: [
      { pos: 0, color: [255, 0, 0] },
      { pos: 1, color: [0, 0, 255] }
    ]
  },
  {
    rule: 'fewer than 2 stops fall back to the default',
    saved: JSON.stringify([{ pos: 0, color: [255, 0, 0] }]),
    repaired: DEFAULT_STOPS
  },
  {
    rule: 'invalid JSON falls back to the default',
    saved: '[{"pos":0',
    repaired: DEFAULT_STOPS
  },
  {
    rule: 'a value that is not an array falls back to the default',
    saved: '{}',
    repaired: DEFAULT_STOPS
  },
  {
    rule: 'only the usable stops are kept',
    saved: JSON.stringify([
      { pos: 0, color: [255, 0, 0] },
      null,
      { pos: 'a', color: [1, 2, 3] },
      { pos: 0.5 },
      { pos: 1, color: [0, 0, 255] }
    ]),
    repaired: [
      { pos: 0, color: [255, 0, 0] },
      { pos: 1, color: [0, 0, 255] }
    ]
  }
]

type EditorPointer = {
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel'
  x: number
  y: number
  button?: number
  buttons?: number
}

async function setWidgetValue(
  comfyPage: ComfyPage,
  id: NodeId,
  name: string,
  value: string
) {
  await comfyPage.page.evaluate(
    ({ nodeId, name, value }) => {
      window
        .app!.graph.getNodeById(nodeId)!
        .widgets!.find((widget) => widget.name === name)!.value = value
    },
    { nodeId: id, name, value }
  )
}

async function setGradient(
  comfyPage: ComfyPage,
  id: NodeId,
  stops: { pos: number; color: number[] }[]
) {
  await comfyPage.page.evaluate(
    ({ nodeId, value }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      const widget = node.widgets!.find(
        (widget) => widget.name === 'gradient_colors'
      )!
      widget.value = value
      widget.callback?.(value)
    },
    { nodeId: id, value: JSON.stringify(stops) }
  )
}

async function gradientColors(comfyPage: ComfyPage, id: NodeId) {
  return JSON.parse(
    String(await widgetState(comfyPage, id, 'gradient_colors', ['value']))
  )
}

async function folderStructure(comfyPage: ComfyPage, id: NodeId) {
  return JSON.parse(
    String(await widgetState(comfyPage, id, 'folder_structure', ['value']))
  )
}

async function sendEditorPointers(
  comfyPage: ComfyPage,
  id: NodeId,
  pointers: EditorPointer[]
): Promise<unknown[]> {
  return comfyPage.page.evaluate(
    ({ nodeId, pointers, width, padding }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      const editor = node.widgets!.find(
        (widget) => widget.name === 'gradient_editor'
      )!
      const ctx = document.createElement('canvas').getContext('2d')!
      editor.draw?.(ctx, node, width, 0, 0)
      return pointers.map(({ type, x, y, button = 0, buttons = 1 }) =>
        Reflect.apply(editor.mouse!, editor, [
          new PointerEvent(type, { button, buttons }),
          [padding + x, y],
          node
        ])
      )
    },
    {
      nodeId: id,
      pointers,
      width: PROBE_WIDGET_WIDTH,
      padding: EDITOR_PADDING
    }
  )
}

function barPointer(
  type: EditorPointer['type'],
  fraction: number,
  init: Pick<EditorPointer, 'button' | 'buttons'> = {}
): EditorPointer {
  return { type, x: PROBE_BAR_WIDTH * fraction, y: BAR_MIDDLE, ...init }
}

function sliderMiddle(channel: number) {
  return (
    COLOR_EDITOR_TOP +
    SLIDERS_TOP +
    channel * SLIDER_SPACING +
    SLIDER_HEIGHT / 2
  )
}

async function sliderHighlightRect(comfyPage: ComfyPage, id: NodeId) {
  const bar = await gradientBarRect(comfyPage, id)
  return {
    x: bar.x + SLIDER_LEFT,
    y: bar.y + sliderMiddle(GREEN_CHANNEL) - SLIDER_HEIGHT / 2 - 3,
    width: bar.width - SLIDER_LEFT - SLIDER_RIGHT_MARGIN,
    height: 4
  }
}

async function removeSavedWorkflow(comfyPage: ComfyPage, path: string) {
  await comfyPage.page.evaluate(async (path) => {
    const store = (window.app!.extensionManager as WorkspaceStore).workflow
    await store.syncWorkflows()
    const workflow = store.getWorkflowByPath(path)
    if (!workflow) return
    await store.closeWorkflow(workflow)
    await store.deleteWorkflow(workflow)
  }, path)
}

async function reloadWorkflow(comfyPage: ComfyPage) {
  await comfyPage.workflow.loadGraphData(
    await comfyPage.workflow.getExportedWorkflow()
  )
}

async function nodeOfType(comfyPage: ComfyPage, type: string) {
  return comfyPage.page.evaluate(
    (type) => window.app!.graph.nodes.find((node) => node.type === type)!.id,
    type
  )
}

async function editTextWidget(
  comfyPage: ComfyPage,
  id: NodeId,
  name: string,
  edit: (input: Locator) => Promise<void>
) {
  if (comfyPage.isVueNodes) {
    const input = comfyPage.vueNodes
      .getNodeLocator(id)
      .locator(`[data-widget-name="${name}"] input`)
    await input.click()
    await edit(input)
    await input.press('Enter')
    return
  }
  const width = await comfyPage.page.evaluate(
    (nodeId) => window.app!.graph.getNodeById(nodeId)!.size[0],
    id
  )
  const point = await legacyWidgetPoint(comfyPage, id, name, width / 2, 10)
  await comfyPage.page.mouse.click(point.x, point.y)
  const input = comfyPage.page.locator('.graphdialog input')
  await edit(input)
  await input.press('Enter')
}

async function retype(input: Locator, text: string) {
  await input.press('ControlOrMeta+a')
  await input.press('Backspace')
  await input.pressSequentially(text)
}

async function addSubfolder(comfyPage: ComfyPage, id: NodeId, name: string) {
  await setWidgetValue(comfyPage, id, 'New Subfolder', name)
  await clickButtonWidget(comfyPage, id, 'Add Subfolder')
}

async function folderTreeHeight(comfyPage: ComfyPage, id: NodeId) {
  return (await folderTreeRect(comfyPage, id)).height
}

async function addBulletHell(comfyPage: ComfyPage) {
  const id = await addPackNode(comfyPage, BULLET_HELL, [150, 200], [600, 400])
  await comfyPage.canvasOps.moveMouseToEmptyArea()
  return { id, field: await nodeLocalRect(comfyPage, id, BULLET_HELL_FIELD) }
}

function fieldPoint(field: ClientRect, fx: number, fy: number) {
  return { x: field.x + field.width * fx, y: field.y + field.height * fy }
}

async function shipDistance(
  comfyPage: ComfyPage,
  field: ClientRect,
  point: { x: number; y: number }
) {
  const ship = await colourCentre(comfyPage, field, GREEN)
  return ship ? Math.hypot(ship.x - point.x, ship.y - point.y) : Infinity
}

async function addTetris(comfyPage: ComfyPage, pos: readonly [number, number]) {
  const id = await addPackNode(comfyPage, TETRIS, pos, [290, 450])
  const board = await nodeLocalRect(comfyPage, id, TETRIS_BOARD)
  await expect
    .poll(() => tetrisPieceCentre(comfyPage, board), {
      message: 'falling piece inside the white board border'
    })
    .not.toBeNull()
  return { id, board, cell: await tetrisCellSize(comfyPage, board) }
}

async function pieceX(comfyPage: ComfyPage, board: ClientRect) {
  return (await tetrisPieceCentre(comfyPage, board))?.x ?? Number.NaN
}

async function pressBoard(comfyPage: ComfyPage, board: ClientRect) {
  await comfyPage.page.mouse.click(
    board.x + board.width / 2,
    board.y + board.height / 2
  )
}

async function pressKeys(
  comfyPage: ComfyPage,
  key: string,
  times: number
): Promise<boolean[]> {
  await comfyPage.page.evaluate(() => {
    if (!window.__fillGameKeydowns)
      document.addEventListener('keydown', (event) =>
        window.__fillGameKeydowns?.push(event.defaultPrevented)
      )
    window.__fillGameKeydowns = []
  })
  for (let press = 0; press < times; press++)
    await comfyPage.page.keyboard.press(key)
  return comfyPage.page.evaluate(() => window.__fillGameKeydowns ?? [])
}

async function countGameRedraws(comfyPage: ComfyPage, id: NodeId) {
  await comfyPage.page.evaluate((nodeId) => {
    const node = window.app!.graph.getNodeById(nodeId)!
    const redraws = { count: 0 }
    const setDirtyCanvas = node.setDirtyCanvas.bind(node)
    node.setDirtyCanvas = (...args: Parameters<typeof setDirtyCanvas>) => {
      redraws.count += 1
      setDirtyCanvas(...args)
    }
    window.__fillGameRedraws = redraws
  }, id)
}

async function gameRedraws(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => window.__fillGameRedraws!.count)
}

async function watchBulletHellEnemies(comfyPage: ComfyPage, id: NodeId) {
  await comfyPage.page.evaluate((nodeId) => {
    const node = window.app!.graph.getNodeById(nodeId)!
    const field = node.widgets?.find(
      (widget) => widget.type === 'fl_bullet_hell'
    )
    const draw = field?.draw
    let lastDraw: Parameters<NonNullable<typeof draw>> | undefined
    if (field && draw) {
      field.draw = (...args) => {
        lastDraw = args
        draw.apply(field, args)
      }
    }
    window.__fillBulletHellEnemies = () => {
      const canvas = document.createElement('canvas')
      canvas.width = 800
      canvas.height = 600
      const ctx = canvas.getContext('2d')!
      if (field && draw) {
        if (!lastDraw) return null
        const [, ...rest] = lastDraw
        draw.call(field, ctx, ...rest)
      } else {
        node.onDrawBackground?.(ctx)
      }
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      const red: number[] = []
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === 255 && pixels[i + 1] === 0 && pixels[i + 2] === 0)
          red.push(i / 4)
      }
      return red.join(',')
    }
  }, id)
}

async function bulletHellEnemies(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => window.__fillBulletHellEnemies!())
}

async function deleteNode(comfyPage: ComfyPage, id: NodeId) {
  await comfyPage.page.evaluate((nodeId) => {
    const graph = window.app!.graph
    graph.remove(graph.getNodeById(nodeId)!)
  }, id)
  await comfyPage.nextFrame()
}

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `ComfyUI_Fill-Nodes widgets${SUFFIX} on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Gradient Image Generator draws its gradient preview', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const bar = await gradientBarRect(comfyPage, id)

        await expect
          .poll(() => countColour(comfyPage, bar, RED, 60), {
            message: 'red end of the gradient'
          })
          .toBeGreaterThan(350)
        expect(await countColour(comfyPage, bar, GREEN, 60)).toBeGreaterThan(
          700
        )
        expect(await countColour(comfyPage, bar, BLUE, 60)).toBeGreaterThan(350)
      })

      test('Gradient Image Generator adds a stop on click and moves a dragged stop', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const quarter = await gradientBarPoint(comfyPage, id, 0.25)
        await comfyPage.page.mouse.click(quarter.x, quarter.y)
        await expect
          .poll(() => gradientStops(comfyPage, id), {
            message: 'click on the bar adds a stop'
          })
          .toEqual([0, 0.25, 0.5, 1])

        const end = await gradientBarPoint(comfyPage, id, 0.75)
        await comfyPage.page.mouse.move(quarter.x, quarter.y)
        await comfyPage.page.mouse.down()
        await comfyPage.page.mouse.move(end.x, end.y, { steps: 6 })
        await comfyPage.page.mouse.up()
        await expect
          .poll(() => gradientStops(comfyPage, id), {
            message: 'dragged stop moves and is sorted'
          })
          .toEqual([0, 0.5, 0.75, 1])
      })

      test('Gradient Image Generator edits a channel by dragging its slider and drops the slider on release', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const bar = await gradientBarRect(comfyPage, id)
        const y = bar.y + sliderMiddle(GREEN_CHANNEL)
        const selectedGreen = async () =>
          (await gradientColors(comfyPage, id))[0].color[GREEN_CHANNEL]

        await comfyPage.page.mouse.move(bar.x + SLIDER_LEFT + 1, y)
        await comfyPage.page.mouse.down()
        await expect
          .poll(selectedGreen, {
            message: 'a press at the left end sets about 0'
          })
          .toBeLessThanOrEqual(5)
        await comfyPage.page.mouse.move(bar.x + bar.width - 5, y, { steps: 8 })
        await expect
          .poll(selectedGreen, { message: 'a drag to the right end sets 255' })
          .toBe(255)
        const highlight = await sliderHighlightRect(comfyPage, id)
        await expect
          .poll(() => countColour(comfyPage, highlight, YELLOW, 60), {
            message: 'the dragged slider is outlined'
          })
          .toBeGreaterThan(50)

        await comfyPage.page.mouse.up()
        await expect
          .poll(() => countColour(comfyPage, highlight, YELLOW, 60), {
            message: 'the outline goes on release'
          })
          .toBe(0)
        expect((await gradientColors(comfyPage, id))[0].color).toEqual([
          255, 255, 0
        ])
      })

      test('Gradient Image Generator ends a drag released outside the editor', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const half = await gradientBarPoint(comfyPage, id, 0.5)
        const target = await gradientBarPoint(comfyPage, id, 0.8)
        const node = await nodeScreenRect(comfyPage, id)
        await comfyPage.page.mouse.move(half.x, half.y)
        await comfyPage.page.mouse.down()
        await comfyPage.page.mouse.move(target.x, node.y + node.height + 40, {
          steps: 6
        })
        await comfyPage.page.mouse.up()
        await expect
          .poll(() => gradientStops(comfyPage, id), {
            message: 'the stop follows the drag outside the editor'
          })
          .toEqual([0, 0.8, 1])

        await sendEditorPointers(comfyPage, id, [
          barPointer('pointermove', 0.2)
        ])
        expect(
          await gradientStops(comfyPage, id),
          'the released stop no longer follows the pointer'
        ).toEqual([0, 0.8, 1])
      })

      test('Gradient Image Generator starts each press without a stale drag', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        await sendEditorPointers(comfyPage, id, [
          barPointer('pointerdown', 0.5),
          { type: 'pointerdown', ...SWATCH_CENTRE },
          barPointer('pointermove', 0.9)
        ])
        expect(
          await gradientStops(comfyPage, id),
          'a press on the swatch ends the unreleased stop drag'
        ).toEqual([0, 0.5, 1])
      })

      test('Gradient Image Generator keeps three channels after a click on the bottom edge of the sliders', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const selectedBlue = async () =>
          (await gradientColors(comfyPage, id))[0].color[BLUE_CHANNEL]
        await sendEditorPointers(comfyPage, id, [
          { type: 'pointerdown', x: SLIDER_LEFT + 10, y: SLIDER_AREA_BOTTOM },
          { type: 'pointerup', x: SLIDER_LEFT + 10, y: SLIDER_AREA_BOTTOM }
        ])
        const stops: { color: number[] }[] = await gradientColors(comfyPage, id)
        expect(stops.map((stop) => stop.color.length)).toEqual([3, 3, 3])
        expect(
          await selectedBlue(),
          'the bottom edge is outside the sliders'
        ).toBe(0)

        await sendEditorPointers(comfyPage, id, [
          {
            type: 'pointerdown',
            x: SLIDER_LEFT + 10,
            y: SLIDER_AREA_BOTTOM - 1
          },
          { type: 'pointerup', x: SLIDER_LEFT + 10, y: SLIDER_AREA_BOTTOM - 1 }
        ])
        expect(
          await selectedBlue(),
          'a press just inside the bottom edge edits the Blue channel'
        ).toBeGreaterThan(0)
      })

      test('Gradient Image Generator ends a drag on pointercancel', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        await sendEditorPointers(comfyPage, id, [
          barPointer('pointerdown', 0.5),
          barPointer('pointercancel', 0.5),
          barPointer('pointermove', 0.9)
        ])
        expect(await gradientStops(comfyPage, id)).toEqual([0, 0.5, 1])
      })

      test('Gradient Image Generator ends a drag on a move with no button held', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        await sendEditorPointers(comfyPage, id, [
          barPointer('pointerdown', 0.5),
          barPointer('pointermove', 0.9, { buttons: 0 }),
          barPointer('pointermove', 0.9)
        ])
        expect(await gradientStops(comfyPage, id)).toEqual([0, 0.5, 1])
      })

      test('Gradient Image Generator ignores a right-button press', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const handled = await sendEditorPointers(comfyPage, id, [
          barPointer('pointerdown', 0.25, { button: 2, buttons: 2 })
        ])
        expect(handled, 'the press is left to the canvas').toEqual([false])
        expect(await gradientStops(comfyPage, id)).toEqual([0, 0.5, 1])
      })

      test('Gradient Image Generator clamps a click in the right margin and keeps drawing', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        await setGradient(comfyPage, id, [
          { pos: 0, color: [255, 0, 0] },
          { pos: 0.5, color: [255, 0, 0] }
        ])
        const bar = await gradientBarRect(comfyPage, id)

        await comfyPage.page.mouse.click(
          bar.x + bar.width + 3,
          bar.y + bar.height / 2
        )
        await expect
          .poll(() => gradientStops(comfyPage, id), {
            message: 'margin click adds a stop at 1'
          })
          .toEqual([0, 0.5, 1])
        await expect
          .poll(() => countColour(comfyPage, bar, RED, 60), {
            message: 'the gradient is still drawn'
          })
          .toBeGreaterThan(3_000)
      })

      test('Gradient Image Generator keeps a saved gradient when the workflow loads', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const saved = JSON.stringify(BLUE_STOPS)
        const serialised = await comfyPage.page.evaluate(
          ({ nodeId, saved }) => {
            const node = window.app!.graph.getNodeById(nodeId)!
            node.widgets!.find(
              (widget) => widget.name === 'gradient_colors'
            )!.value = saved
            return {
              values: node.serialize().widgets_values,
              slot: node.widgets!.findIndex(
                (widget) => widget.name === 'gradient_colors'
              )
            }
          },
          { nodeId: id, saved }
        )
        expect(
          serialised.values,
          'the editor adds no saved value'
        ).toHaveLength(7)
        expect(serialised.values?.[serialised.slot]).toBe(saved)

        await reloadWorkflow(comfyPage)
        const loaded = await nodeOfType(comfyPage, GRADIENT)
        expect(
          await widgetState(comfyPage, loaded, 'gradient_colors', ['value'])
        ).toBe(saved)
        const bar = await gradientBarRect(comfyPage, loaded)
        await expect
          .poll(() => countColour(comfyPage, bar, BLUE, 60), {
            message: 'editor redrawn from the saved gradient'
          })
          .toBeGreaterThan(5_000)
        await expect.poll(() => countColour(comfyPage, bar, RED, 60)).toBe(0)
      })

      for (const { rule, saved, repaired } of REPAIR_CASES) {
        test(`Gradient Image Generator repairs a saved gradient on load: ${rule}`, async ({
          comfyPage
        }) => {
          const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
          await setWidgetValue(comfyPage, id, 'gradient_colors', saved)

          await reloadWorkflow(comfyPage)
          expect(await gradientColors(comfyPage, id)).toEqual(repaired)
        })
      }

      test('Gradient Image Generator repairs a saved stop outside 0..1 on load', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        await setWidgetValue(
          comfyPage,
          id,
          'gradient_colors',
          JSON.stringify([
            { pos: 0, color: [0, 0, 255] },
            { pos: 1.04, color: [0, 0, 255] }
          ])
        )

        await reloadWorkflow(comfyPage)
        const loaded = await nodeOfType(comfyPage, GRADIENT)
        const bar = await gradientBarRect(comfyPage, loaded)
        await expect
          .poll(() => countColour(comfyPage, bar, BLUE, 60), {
            message: 'editor draws the saved stops'
          })
          .toBeGreaterThan(5_000)
        await expect.poll(() => countColour(comfyPage, bar, RED, 60)).toBe(0)

        const quarter = await gradientBarPoint(comfyPage, loaded, 0.25)
        await comfyPage.page.mouse.click(quarter.x, quarter.y)
        await expect
          .poll(() => gradientStops(comfyPage, loaded), {
            message: 'the next edit keeps the stop clamped to 1'
          })
          .toEqual([0, 0.25, 1])
      })

      test('Gradient Image Generator keeps a value typed one character at a time', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const typed = JSON.stringify(BLUE_STOPS)
        await editTextWidget(comfyPage, id, 'gradient_colors', (input) =>
          retype(input, typed)
        )

        await expect
          .poll(() => widgetState(comfyPage, id, 'gradient_colors', ['value']))
          .toBe(typed)
        const bar = await gradientBarRect(comfyPage, id)
        await expect
          .poll(() => countColour(comfyPage, bar, BLUE, 60), {
            message: 'editor shows the typed gradient'
          })
          .toBeGreaterThan(5_000)
        await expect.poll(() => countColour(comfyPage, bar, RED, 60)).toBe(0)

        await editTextWidget(comfyPage, id, 'gradient_colors', (input) =>
          retype(input, typed.slice(0, -1))
        )
        await expect
          .poll(() => widgetState(comfyPage, id, 'gradient_colors', ['value']))
          .toBe(typed.slice(0, -1))
        await expect
          .poll(() => countColour(comfyPage, bar, RED, 60), {
            message: 'a half-typed value leaves the editor as it was'
          })
          .toBe(0)
      })

      test('Opening a saved workflow does not mark it modified', async ({
        comfyPage
      }) => {
        const gradient = await addPackNode(comfyPage, GRADIENT, [200, 160])
        const saveImages = await addPackNode(comfyPage, SAVE_IMAGES, [700, 120])
        await setWidgetValue(
          comfyPage,
          gradient,
          'gradient_colors',
          JSON.stringify(BLUE_STOPS, null, 1)
        )
        await setWidgetValue(
          comfyPage,
          saveImages,
          'folder_structure',
          JSON.stringify([{ name: 'aaa', children: [] }], null, 1)
        )
        const name = `fill-nodes-${Date.now()}`
        const path = `workflows/${name}.json`
        await comfyPage.page.evaluate(async (path) => {
          await window.app!.api.storeUserData(
            path,
            JSON.stringify(window.app!.graph.serialize()),
            { overwrite: true, stringify: false, throwOnError: true }
          )
        }, path)
        const captureState = () =>
          comfyPage.page.evaluate(() => {
            ;(
              window.app!.extensionManager as WorkspaceStore
            ).workflow.activeWorkflow!.changeTracker.captureCanvasState()
          })

        try {
          await comfyPage.workflow.openPersistedWorkflow(name)
          await comfyPage.workflow.switchToTab(name)
          await comfyPage.nextFrame()
          await captureState()
          expect(await comfyPage.workflow.getActiveWorkflowPath()).toBe(path)
          expect(await comfyPage.workflow.isCurrentWorkflowModified()).toBe(
            false
          )
          const loadedGradient = await nodeOfType(comfyPage, GRADIENT)
          const loadedSaveImages = await nodeOfType(comfyPage, SAVE_IMAGES)
          expect(
            await widgetState(comfyPage, loadedGradient, 'gradient_colors', [
              'value'
            ]),
            'the load wrote the compact value back'
          ).toBe(JSON.stringify(BLUE_STOPS))
          expect(
            await widgetState(comfyPage, loadedSaveImages, 'folder_structure', [
              'value'
            ])
          ).toBe(JSON.stringify([{ name: 'aaa', children: [] }]))

          const quarter = await gradientBarPoint(
            comfyPage,
            loadedGradient,
            0.25
          )
          await comfyPage.page.mouse.click(quarter.x, quarter.y)
          await captureState()
          await expect
            .poll(() => comfyPage.workflow.isCurrentWorkflowModified(), {
              message: 'an edit marks the workflow modified'
            })
            .toBe(true)
        } finally {
          await removeSavedWorkflow(comfyPage, path)
        }
      })

      test('Save Images shows its folder tree and removes the folder picked in it', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, SAVE_IMAGES, [200, 120])
        if (comfyPage.isVueNodes) {
          const node = comfyPage.vueNodes.getNodeLocator(id)
          await expect(
            node.locator('[data-widget-name="base_directory"]')
          ).toBeVisible()
          await expect(
            node.locator('[data-widget-name="folder_structure"]'),
            'the raw folder_structure text is hidden'
          ).toBeHidden()
        }
        const emptyHeight = await folderTreeHeight(comfyPage, id)
        await setWidgetValue(
          comfyPage,
          id,
          'folder_structure',
          JSON.stringify([
            { name: 'aaa', children: [] },
            { name: 'bbb', children: [] }
          ])
        )
        await clickButtonWidget(comfyPage, id, 'Refresh Folder Structure')
        await comfyPage.canvasOps.moveMouseToEmptyArea()

        await expect
          .poll(() => folderTreeHeight(comfyPage, id), {
            message: 'tree grows by two rows'
          })
          .toBeCloseTo(emptyHeight + 2 * FOLDER_ROW_HEIGHT, 0)
        const tree = await folderTreeRect(comfyPage, id)
        await expect
          .poll(() => countColour(comfyPage, tree, FOLDER_PANEL_GREY, 3), {
            message: 'folder tree panel drawn'
          })
          .toBeGreaterThan(9_000)

        const bbb = await folderRowPoint(comfyPage, id, 2)
        await comfyPage.page.mouse.click(bbb.x, bbb.y)
        await clickButtonWidget(comfyPage, id, 'Remove Selected Folder')

        await expect
          .poll(() => folderStructure(comfyPage, id))
          .toEqual([{ name: 'aaa', children: [] }])
      })

      test('Save Images shows the saved folders after a reload and keeps them on the next add', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, SAVE_IMAGES, [200, 120])
        const emptyHeight = await folderTreeHeight(comfyPage, id)
        await setWidgetValue(
          comfyPage,
          id,
          'folder_structure',
          JSON.stringify([
            { name: 'aaa', children: [] },
            { name: 'bbb', children: [] }
          ])
        )

        await reloadWorkflow(comfyPage)
        const loaded = await nodeOfType(comfyPage, SAVE_IMAGES)
        await expect
          .poll(() => folderTreeHeight(comfyPage, loaded), {
            message: 'the reloaded tree shows both saved folders'
          })
          .toBeCloseTo(emptyHeight + 2 * FOLDER_ROW_HEIGHT, 0)

        const bbb = await folderRowPoint(comfyPage, loaded, 2)
        await comfyPage.page.mouse.click(bbb.x, bbb.y)
        await addSubfolder(comfyPage, loaded, 'ccc')
        await expect
          .poll(() => folderStructure(comfyPage, loaded))
          .toEqual([
            { name: 'aaa', children: [] },
            { name: 'bbb', children: [{ name: 'ccc', children: [] }] }
          ])
      })

      test('Save Images shrinks back after its folders are removed', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, SAVE_IMAGES, [200, 120])
        const nodeHeight = () =>
          comfyPage.page.evaluate(
            (nodeId) => window.app!.graph.getNodeById(nodeId)!.size[1],
            id
          )
        const emptyHeight = await nodeHeight()
        for (const name of ['aaa', 'bbb', 'ccc'])
          await addSubfolder(comfyPage, id, name)
        await expect
          .poll(nodeHeight, { message: 'the node grows by three rows' })
          .toBeCloseTo(emptyHeight + 3 * FOLDER_ROW_HEIGHT, 0)

        for (const remaining of [2, 1, 0]) {
          const firstFolder = await folderRowPoint(comfyPage, id, 1)
          await comfyPage.page.mouse.click(firstFolder.x, firstFolder.y)
          await clickButtonWidget(comfyPage, id, 'Remove Selected Folder')
          await expect
            .poll(() => folderStructure(comfyPage, id))
            .toHaveLength(remaining)
        }
        await expect
          .poll(nodeHeight, { message: 'the node is back to its empty height' })
          .toBeCloseTo(emptyHeight, 0)
      })

      test('Save Images keeps a widened size after a reload', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, SAVE_IMAGES, [200, 120])
        const widened = await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          node.setSize([600, node.size[1] + 100])
          return [...node.size]
        }, id)

        await reloadWorkflow(comfyPage)
        const loaded = await nodeOfType(comfyPage, SAVE_IMAGES)
        const size = await comfyPage.page.evaluate(
          (nodeId) => [...window.app!.graph.getNodeById(nodeId)!.size],
          loaded
        )
        expect(size[0]).toBeCloseTo(widened[0], 0)
        expect(size[1]).toBeCloseTo(widened[1], 0)
      })

      test('Save Images repairs a malformed folder_structure on load and keeps it on the next add', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, SAVE_IMAGES, [200, 120])
        await addPackNode(comfyPage, GRADIENT, [700, 120])
        const emptyHeight = await folderTreeHeight(comfyPage, id)
        await setWidgetValue(
          comfyPage,
          id,
          'folder_structure',
          JSON.stringify([
            { name: 'aaa' },
            { name: 5 },
            { name: 'portraits', children: [{ name: 'x' }] },
            'junk'
          ])
        )
        const repaired = [
          { name: 'aaa', children: [] },
          { name: 'portraits', children: [{ name: 'x', children: [] }] }
        ]

        await comfyPage.page.evaluate((nodeId) => {
          Reflect.set(
            window,
            'fillStaleNode',
            window.app!.graph.getNodeById(nodeId)
          )
        }, id)
        await reloadWorkflow(comfyPage)
        expect(
          await comfyPage.page.evaluate(
            () =>
              !window.app!.graph.nodes.includes(
                Reflect.get(window, 'fillStaleNode')
              )
          ),
          'the workflow was reloaded, not aborted'
        ).toBe(true)
        await comfyPage.page.evaluate(() =>
          Reflect.deleteProperty(window, 'fillStaleNode')
        )
        const types = await comfyPage.page.evaluate(() =>
          window.app!.graph.nodes.map((node) => node.type)
        )
        expect(types).toHaveLength(2)
        expect(types).toEqual(expect.arrayContaining([GRADIENT, SAVE_IMAGES]))

        const loaded = await nodeOfType(comfyPage, SAVE_IMAGES)
        await expect
          .poll(() => folderTreeHeight(comfyPage, loaded), {
            message: 'the repaired folders are shown'
          })
          .toBeCloseTo(emptyHeight + 3 * FOLDER_ROW_HEIGHT, 0)
        expect(await folderStructure(comfyPage, loaded)).toEqual(repaired)

        await addSubfolder(comfyPage, loaded, 'new')
        await expect
          .poll(() => folderStructure(comfyPage, loaded))
          .toEqual([...repaired, { name: 'new', children: [] }])
      })
    }
  )
}

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `ComfyUI_Fill-Nodes games${SUFFIX} on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Bullet Hell draws its game field with the ship and enemies', async ({
        comfyPage
      }) => {
        const { field } = await addBulletHell(comfyPage)

        await expect
          .poll(() => countColour(comfyPage, field, BLACK, 8), {
            message: 'black game field'
          })
          .toBeGreaterThan(60_000)
        await expect
          .poll(() => countColour(comfyPage, field, RED, 40), {
            message: 'red enemies'
          })
          .toBeGreaterThan(70)
        await expect
          .poll(() => countColour(comfyPage, field, GREEN, 40), {
            message: 'lime ship'
          })
          .toBeGreaterThan(9)
      })

      test('Bullet Hell steers the ship only while the button is held', async ({
        comfyPage
      }) => {
        const { field } = await addBulletHell(comfyPage)
        const press = fieldPoint(field, 0.3, 0.35)
        const held = fieldPoint(field, 0.7, 0.65)
        const hover = fieldPoint(field, 0.5, 0.2)
        await expect
          .poll(() => countColour(comfyPage, field, GREEN, 40), {
            message: 'lime ship'
          })
          .toBeGreaterThan(9)
        expect(
          await shipDistance(comfyPage, field, press),
          'the ship starts away from the press'
        ).toBeGreaterThan(SHIP_REACH * 3)

        await comfyPage.page.mouse.move(press.x, press.y)
        await comfyPage.page.mouse.down()
        await expect
          .poll(() => shipDistance(comfyPage, field, press), {
            message: 'a press moves the ship to the pointer'
          })
          .toBeLessThan(SHIP_REACH)
        await comfyPage.page.mouse.move(held.x, held.y, { steps: 8 })
        await expect
          .poll(() => shipDistance(comfyPage, field, held), {
            message: 'the ship follows the held pointer'
          })
          .toBeLessThan(SHIP_REACH)

        await comfyPage.page.mouse.up()
        await comfyPage.page.mouse.move(hover.x, hover.y, { steps: 8 })
        await comfyPage.idleFrames(5)
        expect(
          await shipDistance(comfyPage, field, held),
          'a move with no button held leaves the ship where it was let go'
        ).toBeLessThan(SHIP_REACH)
      })

      test('Bullet Hell stops its game loop when deleted', async ({
        comfyPage
      }) => {
        const { id } = await addBulletHell(comfyPage)
        await watchBulletHellEnemies(comfyPage, id)
        await expect
          .poll(() => bulletHellEnemies(comfyPage), {
            message: 'the enemies are drawn'
          })
          .toBeTruthy()
        const running = await bulletHellEnemies(comfyPage)
        await comfyPage.idleFrames(10)
        expect(
          await bulletHellEnemies(comfyPage),
          'the enemies move while the node is in the graph'
        ).not.toBe(running)

        await deleteNode(comfyPage, id)
        const stopped = await bulletHellEnemies(comfyPage)
        await comfyPage.idleFrames(10)
        expect(
          await bulletHellEnemies(comfyPage),
          'the enemies no longer move after the node is deleted'
        ).toBe(stopped)
      })

      test('Tetris draws its playfield with a falling piece', async ({
        comfyPage
      }) => {
        const { board } = await addTetris(comfyPage, [300, 170])

        await expect
          .poll(() => countColour(comfyPage, board, BLACK, 8), {
            message: 'black playfield'
          })
          .toBeGreaterThan(25_000)
        await expect
          .poll(
            async () =>
              (await countColour(comfyPage, board, [255, 255, 255], 8)) > 800,
            { message: 'white board border' }
          )
          .toBe(true)
      })

      test('Tetris takes arrow keys only after its board is pressed', async ({
        comfyPage
      }) => {
        const { board, cell } = await addTetris(comfyPage, [300, 170])
        const unpressed = await pieceX(comfyPage, board)
        expect(
          await pressKeys(comfyPage, 'ArrowLeft', 3),
          'keys before a press are not prevented'
        ).toEqual([false, false, false])
        expect(
          Math.abs((await pieceX(comfyPage, board)) - unpressed),
          'keys before a press leave the piece where it is'
        ).toBeLessThan(cell)

        await pressBoard(comfyPage, board)
        const pressed = await pieceX(comfyPage, board)
        expect(
          await pressKeys(comfyPage, 'ArrowLeft', 3),
          'keys after a press are prevented'
        ).toEqual([true, true, true])
        await expect
          .poll(() => pieceX(comfyPage, board), {
            message: 'ArrowLeft moves the piece left'
          })
          .toBeLessThan(pressed - 2 * cell)
        const left = await pieceX(comfyPage, board)
        expect(await pressKeys(comfyPage, 'ArrowRight', 3)).toEqual([
          true,
          true,
          true
        ])
        await expect
          .poll(() => pieceX(comfyPage, board), {
            message: 'ArrowRight moves the piece right'
          })
          .toBeGreaterThan(left + 2 * cell)
      })

      test('Tetris ignores arrow keys typed into a text field', async ({
        comfyPage
      }) => {
        const { board, cell } = await addTetris(comfyPage, [300, 170])
        await pressBoard(comfyPage, board)
        await comfyPage.page.evaluate(() => {
          const textarea = document.createElement('textarea')
          textarea.dataset.testid = 'fill-games-textarea'
          textarea.style.cssText =
            'position: fixed; left: 0; top: 0; width: 40px; height: 20px'
          document.body.append(textarea)
        })
        const textarea = comfyPage.page.getByTestId('fill-games-textarea')
        await textarea.focus()

        const typing = await pieceX(comfyPage, board)
        expect(
          await pressKeys(comfyPage, 'ArrowLeft', 3),
          'keys typed into the text field are not prevented'
        ).toEqual([false, false, false])
        expect(
          Math.abs((await pieceX(comfyPage, board)) - typing),
          'keys typed into the text field leave the piece where it is'
        ).toBeLessThan(cell)

        await textarea.blur()
        const pressed = await pieceX(comfyPage, board)
        expect(
          await pressKeys(comfyPage, 'ArrowLeft', 3),
          'the pressed board still takes keys outside the text field'
        ).toEqual([true, true, true])
        await expect
          .poll(() => pieceX(comfyPage, board), {
            message: 'ArrowLeft moves the piece left'
          })
          .toBeLessThan(pressed - 2 * cell)
      })

      test('Tetris moves only the last-pressed board', async ({
        comfyPage
      }) => {
        const first = await addTetris(comfyPage, [100, 170])
        const second = await addTetris(comfyPage, [450, 170])

        await pressBoard(comfyPage, first.board)
        const firstStart = await pieceX(comfyPage, first.board)
        const secondStart = await pieceX(comfyPage, second.board)
        expect(await pressKeys(comfyPage, 'ArrowLeft', 3)).toEqual([
          true,
          true,
          true
        ])
        await expect
          .poll(() => pieceX(comfyPage, first.board), {
            message: 'the pressed board moves its piece'
          })
          .toBeLessThan(firstStart - 2 * first.cell)
        expect(
          Math.abs((await pieceX(comfyPage, second.board)) - secondStart),
          'the other board keeps its piece where it is'
        ).toBeLessThan(second.cell)

        await pressBoard(comfyPage, second.board)
        const firstLeft = await pieceX(comfyPage, first.board)
        const secondPressed = await pieceX(comfyPage, second.board)
        expect(await pressKeys(comfyPage, 'ArrowRight', 3)).toEqual([
          true,
          true,
          true
        ])
        await expect
          .poll(() => pieceX(comfyPage, second.board), {
            message: 'the last-pressed board moves its piece'
          })
          .toBeGreaterThan(secondPressed + 2 * second.cell)
        expect(
          Math.abs((await pieceX(comfyPage, first.board)) - firstLeft),
          'the earlier board no longer takes keys'
        ).toBeLessThan(first.cell)
      })

      test('Tetris stops its game loop and its keys when deleted', async ({
        comfyPage
      }) => {
        const { id, board } = await addTetris(comfyPage, [300, 170])
        await countGameRedraws(comfyPage, id)
        await pressBoard(comfyPage, board)
        expect(
          await pressKeys(comfyPage, 'ArrowLeft', 1),
          'the pressed board takes the key'
        ).toEqual([true])
        await expect
          .poll(() => gameRedraws(comfyPage), {
            message: 'the game loop redraws the node while it is in the graph'
          })
          .toBeGreaterThan(10)

        await deleteNode(comfyPage, id)
        const pageErrors: string[] = []
        comfyPage.page.on('pageerror', (error) =>
          pageErrors.push(error.message)
        )
        const stopped = await gameRedraws(comfyPage)
        expect(
          await pressKeys(comfyPage, 'ArrowLeft', 1),
          'a deleted board leaves the key alone'
        ).toEqual([false])
        await comfyPage.idleFrames(10)
        expect(
          await gameRedraws(comfyPage),
          'no redraws after the node is deleted'
        ).toBe(stopped)
        expect(pageErrors).toEqual([])
      })

      test('Saved games keep the original widgets_values', async ({
        comfyPage
      }) => {
        await addPackNode(comfyPage, BULLET_HELL, [150, 200], [600, 400])
        await addPackNode(comfyPage, TETRIS, [800, 170], [290, 450])
        const savedValues = () =>
          comfyPage.page.evaluate(() =>
            Object.fromEntries(
              window.app!.graph.nodes.map((node) => [
                node.type,
                node.serialize().widgets_values
              ])
            )
          )
        const original = {
          [BULLET_HELL]: ORIGINAL_GAME_VALUES,
          [TETRIS]: ORIGINAL_GAME_VALUES
        }
        expect(
          await savedValues(),
          'the game widgets add no saved value'
        ).toEqual(original)

        await reloadWorkflow(comfyPage)
        expect(await savedValues()).toEqual(original)
        const loaded = await nodeOfType(comfyPage, BULLET_HELL)
        const field = await nodeLocalRect(comfyPage, loaded, BULLET_HELL_FIELD)
        await expect
          .poll(() => countColour(comfyPage, field, BLACK, 8), {
            message: 'the reloaded game draws its field'
          })
          .toBeGreaterThan(60_000)
      })
    }
  )
}
