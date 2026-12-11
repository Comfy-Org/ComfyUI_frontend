import type { Locator } from '@playwright/test'

import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  PACK_RENDERERS,
  PACK_TAGS,
  addPackNode,
  showEmptyGraphAtZoomOne,
  widgetState
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'

const ORIGINAL = 'ttN advanced xyPlot'
const STAND_IN = 'ttN advanced xyPlot (Compat)'
const SAMPLER_TITLE = 'pipeKSampler'
const LOADER_TITLE = 'pipeLoader'
const PLOT_LINES = [
  'Add Plot Line: Only Values Label',
  'Add Plot Line: Title and Values Label',
  'Add Plot Line: ID, Title and Values Label'
]
const NODES_2 = PACK_RENDERERS[1]

/** A pipeLoader feeding a pipeKSampler whose adv_xyPlot input is a `plotType` node. */
async function addPlotGraph(comfyPage: ComfyPage, plotType: string) {
  const loader = await addPackNode(
    comfyPage,
    'ttN pipeLoader_v2',
    [900, 100],
    [340, 600]
  )
  const sampler = await addPackNode(
    comfyPage,
    'ttN pipeKSampler_v2',
    [470, 100],
    [400, 600]
  )
  const plot = await addPackNode(comfyPage, plotType, [20, 100], [420, 560])
  await comfyPage.page.evaluate(
    ({ loader, sampler, plot }) => {
      const graph = window.app!.graph
      const samplerNode = graph.getNodeById(sampler)!
      graph
        .getNodeById(loader)!
        .connect(0, samplerNode, samplerNode.findInputSlot('pipe'))
      graph
        .getNodeById(plot)!
        .connect(0, samplerNode, samplerNode.findInputSlot('adv_xyPlot'))
      window.app!.canvas.setDirty(true, true)
    },
    { loader, sampler, plot }
  )
  await comfyPage.nextFrame()
  return { loader, sampler, plot }
}

async function xPlotBox(comfyPage: ComfyPage, nodeId: NodeId) {
  if (comfyPage.isVueNodes)
    return comfyPage.vueNodes
      .getNodeLocator(nodeId)
      .locator('[data-widget-name="x_plot"] textarea')
  const widgetId = await comfyPage.page.evaluate((id) => {
    const widget = window
      .app!.graph.getNodeById(id)
      ?.widgets?.find((w) => w.name === 'x_plot')
    const domId: unknown = widget && Reflect.get(widget, 'id')
    return typeof domId === 'string' ? domId : null
  }, nodeId)
  expect(widgetId, 'x_plot is a DOM widget').not.toBeNull()
  return comfyPage.page.locator(`[data-widget-id="${widgetId}"] textarea`)
}

async function clickAfterText(box: Locator) {
  const size = await box.boundingBox()
  if (!size) throw new Error('x_plot has no box')
  await box.click({
    position: { x: size.width * 0.75, y: size.height - 4 }
  })
}

const suggestions = (comfyPage: ComfyPage) =>
  comfyPage.page.getByRole('listbox', { name: 'Prompt suggestions' })

const PLOT_BOX_SETUPS = [
  ...PACK_RENDERERS.map((renderer) => ({
    title: `tinyterra xyPlot stand-in on ${renderer.name}`,
    type: STAND_IN,
    tags: renderer.tags
  })),
  {
    title: `tinyterra xyPlot patched original on ${NODES_2.name}`,
    type: ORIGINAL,
    tags: NODES_2.tags
  }
]

for (const setup of PLOT_BOX_SETUPS) {
  test.describe(
    setup.title,
    { tag: [...PACK_TAGS, '@node', ...setup.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('a click in the empty x_plot box lists Add Plot Line, then the plot nodes', async ({
        comfyPage
      }) => {
        const { loader, sampler, plot } = await addPlotGraph(
          comfyPage,
          setup.type
        )
        const box = await xPlotBox(comfyPage, plot)
        await expect(box).toBeVisible()

        await box.click()

        await expect(suggestions(comfyPage).getByRole('option')).toHaveText([
          ...PLOT_LINES,
          `[${sampler}] - ${SAMPLER_TITLE}`,
          `[${loader}] - ${LOADER_TITLE}`
        ])
      })

      test('a plot point is built by picking the node, the widget and its value', async ({
        comfyPage
      }) => {
        const { loader, sampler, plot } = await addPlotGraph(
          comfyPage,
          setup.type
        )
        const box = await xPlotBox(comfyPage, plot)
        const list = suggestions(comfyPage)
        const steps = String(
          await widgetState(comfyPage, sampler, 'steps', ['value'])
        )
        const point = `[${sampler}:steps='${steps}']`
        await box.click()

        await comfyPage.page.keyboard.type('[')
        await expect(list.getByRole('option')).toHaveText([
          `[${sampler}] - ${SAMPLER_TITLE}`,
          `[${loader}] - ${LOADER_TITLE}`
        ])
        await list
          .getByRole('option', {
            name: `[${sampler}] - ${SAMPLER_TITLE}`,
            exact: true
          })
          .click()
        await expect(box).toHaveValue(`[${sampler}:`)

        await comfyPage.page.keyboard.type('ste')
        await list.getByRole('option', { name: 'steps', exact: true }).click()
        await expect(box).toHaveValue(`[${sampler}:steps='`)

        await clickAfterText(box)
        await expect(list.getByRole('option')).toHaveText([steps])
        await comfyPage.page.keyboard.press('Enter')

        await expect(box).toHaveValue(point)
        await expect(list).toHaveCount(0)
        await expect
          .poll(() => widgetState(comfyPage, plot, 'x_plot', ['value']))
          .toBe(point)
      })

      test('Enter on a blank line of a filled box types a newline and opens no list', async ({
        comfyPage
      }) => {
        const { sampler, plot } = await addPlotGraph(comfyPage, setup.type)
        const box = await xPlotBox(comfyPage, plot)
        const text = `<1:v_label>\n[${sampler}:steps='20']\n`
        await box.fill(text)

        await clickAfterText(box)
        await comfyPage.page.keyboard.press('Enter')

        await expect(box).toHaveValue(`${text}\n`)
        await comfyPage.nextFrame()
        await expect(suggestions(comfyPage)).toHaveCount(0)
        await expect
          .poll(() => widgetState(comfyPage, plot, 'x_plot', ['value']))
          .toBe(`${text}\n`)
      })

      test('the prompt keeps the node class_type and takes x_plot from the box', async ({
        comfyPage
      }) => {
        const { sampler, plot } = await addPlotGraph(comfyPage, setup.type)
        const box = await xPlotBox(comfyPage, plot)
        const text = `<1:v_label>\n[${sampler}:steps='20']`
        await box.fill(text)
        await expect
          .poll(() => widgetState(comfyPage, plot, 'x_plot', ['value']))
          .toBe(text)

        const queued = await comfyPage.page.evaluate(async (id) => {
          const { output } = await window.app!.graphToPrompt()
          const node = output[String(id)]
          return { classType: node.class_type, xPlot: node.inputs.x_plot }
        }, plot)

        expect(queued).toEqual({ classType: setup.type, xPlot: text })
      })
    }
  )
}

test.describe(
  `tinyterra xyPlot gap control on ${NODES_2.name}`,
  { tag: [...PACK_TAGS, '@node', ...NODES_2.tags] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await showEmptyGraphAtZoomOne(comfyPage)
    })

    test('the unpatched original opens no list on a click or a typed [', async ({
      comfyPage
    }) => {
      const { plot } = await addPlotGraph(comfyPage, ORIGINAL)
      const box = await xPlotBox(comfyPage, plot)
      const packMenu = comfyPage.page.locator('.ttN-dropdown')

      await box.click()
      await expect(box).toBeFocused()
      await comfyPage.nextFrame()
      await expect(suggestions(comfyPage)).toHaveCount(0)
      await expect(packMenu).toHaveCount(0)

      await comfyPage.page.keyboard.type('[')
      await expect(box).toHaveValue('[')
      await comfyPage.nextFrame()
      await expect(suggestions(comfyPage)).toHaveCount(0)
      await expect(packMenu).toHaveCount(0)
    })
  }
)
