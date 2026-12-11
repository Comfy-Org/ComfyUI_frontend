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
  expectPackLoaded,
  graphToClient,
  redrawCanvas,
  showEmptyGraphAtZoomOne
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { POWER_LORA } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.rgthree'

const STAND_IN = `${POWER_LORA} (Compat)`
const USE_COMPATIBLE = 'Use Compatible Replacement'
const USE_ORIGINAL = 'Use Original Node'

const ROWS = [
  {
    on: true,
    lora: 'swap_alpha.safetensors',
    strength: 0.65,
    strengthTwo: null
  },
  {
    on: false,
    lora: 'swap_beta.safetensors',
    strength: -1.25,
    strengthTwo: null
  }
]

/** The entry ComfyCompatibilityNodes registers for its stand-in, on a ComfyUI that has the compatibility kind. */
const COMPAT_ENTRY = {
  new_node_id: STAND_IN,
  old_node_id: POWER_LORA,
  old_widget_ids: null,
  input_mapping: null,
  output_mapping: null,
  old_pack: 'rgthree-comfy',
  kind: 'compatibility'
}

async function serveCompatEntry(comfyPage: ComfyPage) {
  await comfyPage.page.route(
    (url) => url.pathname.endsWith('/api/node_replacements'),
    async (route) => {
      const response = await route.fetch()
      const served: Record<string, unknown[]> = response.ok()
        ? await response.json()
        : {}
      await route.fulfill({
        json: {
          ...served,
          [POWER_LORA]: [...(served[POWER_LORA] ?? []), COMPAT_ENTRY]
        }
      })
    }
  )
  await comfyPage.workflow.reloadAndWaitForApp()
}

function loraRows(values: unknown) {
  return Array.isArray(values)
    ? values.filter(
        (value) =>
          typeof value === 'object' && value !== null && 'lora' in value
      )
    : []
}

async function nodeState(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate((nodeId) => {
    const node = window.app!.graph.getNodeById(nodeId)
    return {
      type: node?.type,
      values: node?.serialize().widgets_values,
      loraWidgets:
        node?.widgets?.filter((widget) => widget.name.startsWith('lora_'))
          .length ?? 0
    }
  }, id)
}

async function drawnLoraRows(comfyPage: ComfyPage, id: NodeId) {
  await redrawCanvas(comfyPage)
  return comfyPage.page.evaluate(
    (nodeId) =>
      window
        .app!.graph.getNodeById(nodeId)
        ?.widgets?.filter(
          (widget) =>
            widget.name.startsWith('lora_') && typeof widget.last_y === 'number'
        ).length ?? 0,
    id
  )
}

async function expectRowsRendered(comfyPage: ComfyPage, id: NodeId) {
  if (comfyPage.isVueNodes) {
    await expect
      .soft(
        comfyPage.vueNodes
          .getNodeLocator(id)
          .locator('[data-widget-name^="lora_"]'),
        'Vue widget rows for the lora rows'
      )
      .toHaveCount(ROWS.length)
    return
  }
  await expect
    .configure({ soft: true })
    .poll(() => drawnLoraRows(comfyPage, id), {
      message: 'lora rows drawn on the canvas'
    })
    .toBe(ROWS.length)
}

async function savedPowerLoraWorkflow(comfyPage: ComfyPage) {
  const id = await addPackNode(comfyPage, POWER_LORA, [300, 300], [420, 220])
  const added = await comfyPage.page.evaluate(
    ({ nodeId, rows }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      const addRow: unknown = Reflect.get(node, 'addNewLoraWidget')
      if (typeof addRow !== 'function') return false
      for (const row of rows) {
        const widget: { value: object } = addRow.call(node, row.lora)
        widget.value = { ...widget.value, ...row }
      }
      return true
    },
    { nodeId: id, rows: ROWS }
  )
  expect(added, 'addNewLoraWidget is the pack API').toBe(true)
  return { id, workflow: await comfyPage.workflow.getExportedWorkflow() }
}

async function openNodeMenu(comfyPage: ComfyPage, id: NodeId) {
  if (comfyPage.isVueNodes) {
    await comfyPage.contextMenu.openFor(
      comfyPage.vueNodes
        .getNodeLocator(id)
        .locator('[data-testid^="node-header-"]')
    )
    return
  }
  const title = await comfyPage.page.evaluate((nodeId) => {
    const node = window.app!.graph.getNodeById(nodeId)!
    return [
      node.pos[0] + 60,
      node.pos[1] - window.LiteGraph!.NODE_TITLE_HEIGHT / 2
    ] as const
  }, id)
  const point = await graphToClient(comfyPage, title)
  await comfyPage.page.mouse.click(point.x, point.y, { button: 'right' })
  await expect(comfyPage.contextMenu.menuItem('Title')).toBeVisible()
}

async function swapFromRepairMenu(
  comfyPage: ComfyPage,
  id: NodeId,
  item: string,
  type: string
) {
  await openNodeMenu(comfyPage, id)
  await comfyPage.contextMenu.clickMenuItemExact(item)
  await expect
    .poll(async () => (await nodeState(comfyPage, id)).type)
    .toBe(type)
}

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `Power Lora Loader pack swap on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await expectPackLoaded(comfyPage, 'rgthree-comfy')
        await serveCompatEntry(comfyPage)
        expect(
          await comfyPage.page.evaluate(
            (type) => type in window.LiteGraph!.registered_node_types,
            STAND_IN
          ),
          `${STAND_IN} is registered`
        ).toBe(true)
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      if (renderer.name === 'Nodes 2.0') {
        test('Use Compatible Replacement and Use Original Node keep both lora rows, losslessly', async ({
          comfyPage
        }) => {
          const { id, workflow } = await savedPowerLoraWorkflow(comfyPage)
          await comfyPage.workflow.loadGraphData(workflow)
          const original = await nodeState(comfyPage, id)

          await test.step('original: two distinct rows, saved in widgets_values', async () => {
            expect(original.type).toBe(POWER_LORA)
            expect(loraRows(original.values)).toEqual(ROWS)
            expect(original.loraWidgets).toBe(ROWS.length)
          })

          await test.step(`Repair > ${USE_COMPATIBLE}: the stand-in keeps both rows`, async () => {
            await swapFromRepairMenu(comfyPage, id, USE_COMPATIBLE, STAND_IN)
            const standIn = await nodeState(comfyPage, id)
            expect
              .soft(loraRows(standIn.values), 'stand-in lora rows')
              .toEqual(ROWS)
            expect
              .soft(standIn.loraWidgets, 'stand-in lora_ widgets')
              .toBe(ROWS.length)
            await expectRowsRendered(comfyPage, id)
          })

          await test.step(`Repair > ${USE_ORIGINAL}: widgets_values equal the original's`, async () => {
            await swapFromRepairMenu(comfyPage, id, USE_ORIGINAL, POWER_LORA)
            const restored = await nodeState(comfyPage, id)
            expect
              .soft(restored.values, 'round-trip widgets_values')
              .toEqual(original.values)
            expect
              .soft(restored.loraWidgets, 'restored lora_ widgets')
              .toBe(ROWS.length)
            await expectRowsRendered(comfyPage, id)
          })
        })
      } else {
        test(`The node menu offers no ${USE_COMPATIBLE} on classic`, async ({
          comfyPage
        }) => {
          const { id, workflow } = await savedPowerLoraWorkflow(comfyPage)
          await comfyPage.workflow.loadGraphData(workflow)
          await openNodeMenu(comfyPage, id)
          await expect(
            comfyPage.contextMenu.menuItem(USE_COMPATIBLE)
          ).toBeHidden()
        })
      }

      test(`${USE_ORIGINAL} on a saved stand-in keeps both lora rows, losslessly`, async ({
        comfyPage
      }) => {
        const { id, workflow } = await savedPowerLoraWorkflow(comfyPage)
        await comfyPage.workflow.loadGraphData(workflow)
        const original = await nodeState(comfyPage, id)
        expect(loraRows(original.values)).toEqual(ROWS)

        await comfyPage.workflow.loadGraphData({
          ...workflow,
          nodes: workflow.nodes.map((node) =>
            String(node.id) === String(id) ? { ...node, type: STAND_IN } : node
          )
        })
        const standIn = await nodeState(comfyPage, id)
        expect(standIn.type).toBe(STAND_IN)
        expect(loraRows(standIn.values), 'loaded stand-in rows').toEqual(ROWS)

        await swapFromRepairMenu(comfyPage, id, USE_ORIGINAL, POWER_LORA)
        const restored = await nodeState(comfyPage, id)
        expect
          .soft(restored.values, 'widgets_values after Use Original Node')
          .toEqual(original.values)
        expect
          .soft(restored.loraWidgets, 'restored lora_ widgets')
          .toBe(ROWS.length)
        await expectRowsRendered(comfyPage, id)
      })
    }
  )
}
