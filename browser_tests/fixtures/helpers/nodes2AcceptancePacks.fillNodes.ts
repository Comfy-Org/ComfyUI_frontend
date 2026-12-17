import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import type {
  ClientRect,
  Rgb
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  legacyWidgetPoint,
  redrawCanvas,
  widgetState
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { legacyWidgetRow } from '@e2e/fixtures/helpers/legacyWidgetRow'
import { nodeLocalRect } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a1'

export const BLACK: Rgb = [0, 0, 0]

export const FOLDER_PANEL_GRAY: Rgb = [0x2a, 0x2a, 0x2a]

const GRADIENT_BAR_INSET = 10

const GRADIENT_BAR_HEIGHT = 40

const PAINTED_GRADIENT_TOP = 222

const PAINTED_FOLDER_TREE_TOP = 250

const PAINTED_FOLDER_TREE_HEIGHT = 100

const FOLDER_ROW_HEIGHT = 20

const FOLDER_ROW_MIDDLE = 15

const FOLDER_ROW_X = 60

const IMAGE_ADJUSTER_ORIGINAL_INPUTS = [
  'hue',
  'saturation',
  'brightness',
  'contrast',
  'sharpness'
]

type LocalRect = readonly [number, number, number, number]

async function widgetLocalRect(
  comfyPage: ComfyPage,
  id: NodeId,
  name: string
): Promise<LocalRect | undefined> {
  return comfyPage.page.evaluate(
    ({ nodeId, name }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      const widget = node.widgets!.find((widget) => widget.name === name)
      if (!widget?.computeSize) return undefined
      return [
        0,
        widget.y,
        node.size[0],
        widget.computeSize(node.size[0])[1]
      ] as const
    },
    { nodeId: id, name }
  )
}

async function canvasWidgetRect(
  comfyPage: ComfyPage,
  id: NodeId,
  name: string
): Promise<ClientRect | undefined> {
  if (!(await widgetLocalRect(comfyPage, id, name))) return undefined
  if (!comfyPage.isVueNodes) {
    await redrawCanvas(comfyPage)
    const local = await widgetLocalRect(comfyPage, id, name)
    return local && nodeLocalRect(comfyPage, id, local)
  }
  const row = legacyWidgetRow(comfyPage.vueNodes.getNodeLocator(id), name)
  await expect(row).toBeVisible()
  return (await row.boundingBox()) ?? undefined
}

/** Screen rect of the gradient bar: in the editor widget when there is one, else where the pack paints it in onDrawBackground. */
export async function gradientBarRect(
  comfyPage: ComfyPage,
  id: NodeId
): Promise<ClientRect> {
  const editor =
    (await canvasWidgetRect(comfyPage, id, 'gradient_editor')) ??
    (await paintedGradientRow(comfyPage, id))
  return {
    x: editor.x + GRADIENT_BAR_INSET,
    y: editor.y,
    width: editor.width - GRADIENT_BAR_INSET * 2,
    height: GRADIENT_BAR_HEIGHT
  }
}

async function paintedGradientRow(comfyPage: ComfyPage, id: NodeId) {
  return nodeLocalRect(comfyPage, id, [
    0,
    PAINTED_GRADIENT_TOP,
    await nodeWidth(comfyPage, id),
    GRADIENT_BAR_HEIGHT
  ])
}

async function nodeWidth(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate(
    (nodeId) => window.app!.graph.getNodeById(nodeId)!.size[0],
    id
  )
}

/** Screen rect of the Save Images folder panel: the folder_tree widget when there is one, else where the pack paints it in onDrawBackground. */
export async function folderTreeRect(
  comfyPage: ComfyPage,
  id: NodeId
): Promise<ClientRect> {
  return (
    (await canvasWidgetRect(comfyPage, id, 'folder_tree')) ??
    nodeLocalRect(comfyPage, id, [
      0,
      PAINTED_FOLDER_TREE_TOP,
      await nodeWidth(comfyPage, id),
      PAINTED_FOLDER_TREE_HEIGHT
    ])
  )
}

/** Screen point on folder row `row` of the folder panel; row 0 is the base directory. */
export async function folderRowPoint(
  comfyPage: ComfyPage,
  id: NodeId,
  row: number
) {
  const tree = await folderTreeRect(comfyPage, id)
  return {
    x: tree.x + FOLDER_ROW_X,
    y: tree.y + FOLDER_ROW_MIDDLE + FOLDER_ROW_HEIGHT * row
  }
}

export async function gradientBarPoint(
  comfyPage: ComfyPage,
  id: NodeId,
  fraction: number
) {
  const bar = await gradientBarRect(comfyPage, id)
  return { x: bar.x + bar.width * fraction, y: bar.y + bar.height / 2 }
}

export async function gradientStops(comfyPage: ComfyPage, id: NodeId) {
  const value = await widgetState(comfyPage, id, 'gradient_colors', ['value'])
  const stops: { pos: number }[] = JSON.parse(String(value))
  return stops.map((stop) => Math.round(stop.pos * 100) / 100)
}

export async function expectImageAdjusterInputsHidden(
  comfyPage: ComfyPage,
  id: NodeId
) {
  const present = await comfyPage.page.evaluate(
    ({ nodeId, names }) => {
      const widgets = window.app!.graph.getNodeById(nodeId)!.widgets!
      return names.filter((name) =>
        widgets.some((widget) => widget.name === name)
      )
    },
    { nodeId: id, names: IMAGE_ADJUSTER_ORIGINAL_INPUTS }
  )
  expect(present, 'the original inputs still exist').toEqual(
    IMAGE_ADJUSTER_ORIGINAL_INPUTS
  )
  if (comfyPage.isVueNodes) {
    const node = comfyPage.vueNodes.getNodeLocator(id)
    await expect(node.locator('[data-widget-name="Hue"]')).toBeVisible()
    await expect(
      node.locator('[data-widget-name="hue"]'),
      'the original input is hidden behind its slider'
    ).toBeHidden()
    return
  }
  const [withOriginals, withoutOriginals] = await comfyPage.page.evaluate(
    ({ nodeId, names }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      const widgets = node.widgets!
      const withOriginals = node.computeSize()[1]
      node.widgets = widgets.filter((widget) => !names.includes(widget.name))
      const withoutOriginals = node.computeSize()[1]
      node.widgets = widgets
      return [withOriginals, withoutOriginals]
    },
    { nodeId: id, names: IMAGE_ADJUSTER_ORIGINAL_INPUTS }
  )
  expect(withOriginals, 'the hidden original inputs take no space').toBe(
    withoutOriginals
  )
}

export const IMAGE_ADJUSTER_STAND_IN = 'FL_ImageAdjuster (Compat)'

export const IMAGE_ADJUSTER_PREVIEW_EVENT = 'fl_image_adjuster'

/** Feeds `loadId`'s image to each adjuster with its hue, then queues the workflow. */
export async function runImageAdjusters(
  comfyPage: ComfyPage,
  loadId: NodeId,
  filename: string,
  hues: ReadonlyMap<NodeId, number>
) {
  await comfyPage.page.evaluate(
    async ({ loadId, filename, hues }) => {
      const graph = window.app!.graph
      const load = graph.getNodeById(loadId)!
      load.widgets!.find((widget) => widget.name === 'image')!.value = filename
      for (const [id, hue] of hues) {
        const adjuster = graph.getNodeById(id)!
        adjuster.widgets!.find((widget) => widget.name === 'hue')!.value = hue
        load.connect(0, adjuster, 0)
      }
      await window.app!.queuePrompt(0)
    },
    { loadId, filename, hues: [...hues] }
  )
}

/** The Image Adjuster's hidden inputs, by name. */
export function imageAdjusterInputs(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate(
    ({ nodeId, names }) => {
      const widgets = window.app!.graph.getNodeById(nodeId)!.widgets!
      return Object.fromEntries(
        names.map((name) => [
          name,
          widgets.find((widget) => widget.name === name)?.value
        ])
      )
    },
    { nodeId: id, names: IMAGE_ADJUSTER_ORIGINAL_INPUTS }
  )
}

/** Moves the Hue slider through the UI: types into it on Nodes 2.0, clicks near its right end on the classic canvas. */
export async function moveHueSlider(comfyPage: ComfyPage, id: NodeId) {
  if (comfyPage.isVueNodes) {
    const input = comfyPage.vueNodes
      .getNodeLocator(id)
      .locator('[data-widget-name="Hue"] input')
    await input.fill('40')
    await input.press('Enter')
    return
  }
  const point = await legacyWidgetPoint(
    comfyPage,
    id,
    'Hue',
    (await nodeWidth(comfyPage, id)) - 20,
    10
  )
  await comfyPage.page.mouse.click(point.x, point.y)
}
