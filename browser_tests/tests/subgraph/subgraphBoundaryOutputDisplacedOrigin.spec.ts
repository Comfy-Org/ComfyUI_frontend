// Dropping a new wire on an occupied subgraph output replaces its link. The
// displaced origin must be told it lost that link, as SubgraphOutput.disconnect
// already does. A PrimitiveNode makes a missing callback visible: it only
// reverts to "connect to widget input" when told its last link is gone.
// Found while reviewing
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5054344307
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import fixture from '@e2e/assets/subgraphs/subgraph-boundary-output-displaced-primitive.json' with { type: 'json' }
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

const WORKFLOW = 'subgraphs/subgraph-boundary-output-displaced-primitive'
const HOST_ID = '5'
/** Root PrimitiveInt fed by the host's `seed_out`. */
const ROOT_CONSUMER_ID = '6'
/** Feeds the interior PrimitiveInt `1` and the boundary output `seed_out`. */
const DISPLACED_ID = '13'
const SEED_TARGET_ID = '1'
/** Interior PrimitiveInt whose output the user drags onto `seed_out`. */
const REPLACEMENT_ID = '2'
const OUTPUT_NAME = 'seed_out'
const RESET_LABEL = 'connect to widget input'
/** Empty pixels clear of nodes and the minimap. */
const EMPTY_CANVAS = { x: 600, y: 650 }
const SECOND_EMPTY_CANVAS = { x: 750, y: 650 }

interface Shape {
  label: string | undefined
  type: unknown
  links: number
  boundaryOrigin: string | null
}

const BOUNDARY_ONLY: Shape = {
  label: 'INT',
  type: 'INT',
  links: 1,
  boundaryOrigin: DISPLACED_ID,
}
const DISPLACED: Shape = {
  label: RESET_LABEL,
  type: '*',
  links: 0,
  boundaryOrigin: REPLACEMENT_ID,
}

/** The displaced primitive's output slot as drawn, and who feeds `seed_out`. */
function shape(comfyPage: ComfyPage): Promise<Shape> {
  return comfyPage.page.evaluate((id) => {
    const graph = window.app!.canvas.graph! as unknown as {
      getNodeById(id: unknown): {
        outputs: {
          label?: string
          localized_name?: string
          name?: string
          type?: unknown
          links?: number[] | null
        }[]
      } | null
      outputs: { linkIds: number[] }[]
      links: Map<number, { origin_id: unknown }>
    }
    const output = graph.getNodeById(id)!.outputs.at(0)
    const linkId = graph.outputs.at(0)?.linkIds.at(0)
    const link = linkId === undefined ? undefined : graph.links.get(linkId)
    return {
      label: output?.label ?? output?.localized_name ?? output?.name,
      type: output?.type,
      links: output?.links?.length ?? 0,
      boundaryOrigin: link ? String(link.origin_id) : null,
    }
  }, toNodeId(DISPLACED_ID))
}

/** What the queued prompt sends for the root consumer's `value`. */
function rootConsumerValue(comfyPage: ComfyPage): Promise<unknown> {
  return comfyPage.page.evaluate(async (id) => {
    const { output } = await window.app!.graphToPrompt()
    return output[id]?.inputs['value']
  }, ROOT_CONSUMER_ID)
}

async function expectShape(comfyPage: ComfyPage, expected: Shape) {
  await expect.poll(() => shape(comfyPage)).toEqual(expected)
}

/** Nodes 2.0 renders slot labels as text, so the reset is assertable as seen. */
async function expectVisibleLabel(comfyPage: ComfyPage, label: string) {
  await comfyPage.settings.setSetting('Comfy.VueNodes.Enabled', true)
  await expect(comfyPage.vueNodes.getNodeLocator(DISPLACED_ID)).toContainText(
    label,
  )
  await comfyPage.settings.setSetting('Comfy.VueNodes.Enabled', false)
  await comfyPage.nextFrame()
}

test.describe(
  'Subgraph boundary output replaced by a pointer drag',
  { tag: ['@subgraph'] },
  () => {
    test.use({
      initialSettings: {
        'Comfy.LinkRelease.Action': 'no action',
        'Comfy.LinkRelease.ActionShift': 'no action',
      },
    })

    test('keeps the primitive typed when its interior consumer remains connected', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(WORKFLOW)
      const host = await comfyPage.nodeOps.getNodeRefById(HOST_ID)
      await host.navigateIntoSubgraph()
      await expectShape(comfyPage, { ...BOUNDARY_ONLY, links: 2 })

      const replacement = await comfyPage.nodeOps.getNodeRefById(REPLACEMENT_ID)
      await comfyPage.subgraph.connectToOutput(replacement, 0, OUTPUT_NAME)
      await expectShape(comfyPage, {
        ...BOUNDARY_ONLY,
        boundaryOrigin: REPLACEMENT_ID,
      })
      await expectVisibleLabel(comfyPage, 'INT')
      await expect
        .poll(() => rootConsumerValue(comfyPage))
        .toEqual([`${HOST_ID}:${REPLACEMENT_ID}`, 0])
    })

    test('preserves the shared reroute and value until the last consumer disconnects', async ({
      comfyPage,
    }) => {
      const graph = fixture.definitions.subgraphs[0]
      const workflow = {
        ...fixture,
        definitions: {
          subgraphs: [
            {
              ...graph,
              state: { ...graph.state, lastRerouteId: 1 },
              links: graph.links.map((link) => ({ ...link, parentId: 1 })),
              reroutes: [{ id: 1, pos: [460, 210], linkIds: [60, 61] }],
            },
          ],
        },
      }
      await comfyPage.workflowUploadInput.setInputFiles({
        name: 'shared-reroute.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(workflow)),
      })
      await expect(comfyPage.workflowUploadInput).toHaveValue('')
      await comfyPage.nextFrame()
      const host = await comfyPage.nodeOps.getNodeRefById(HOST_ID)
      await host.navigateIntoSubgraph()

      async function expectConsumers(shared: boolean) {
        await expectShape(
          comfyPage,
          shared
            ? { ...BOUNDARY_ONLY, links: 2 }
            : { ...BOUNDARY_ONLY, boundaryOrigin: REPLACEMENT_ID },
        )
        const { workflow, output } = await comfyPage.page.evaluate(() =>
          window.app!.graphToPrompt(),
        )
        expect(output[`${HOST_ID}:${SEED_TARGET_ID}`]?.inputs['value']).toBe(
          111,
        )
        expect(workflow).toMatchObject({
          definitions: {
            subgraphs: [
              {
                nodes: expect.arrayContaining([
                  expect.objectContaining({
                    id: Number(DISPLACED_ID),
                    widgets_values: [111, 'fixed'],
                  }),
                ]),
                reroutes: [{ id: 1, linkIds: shared ? [60, 61] : [60] }],
                links: expect.arrayContaining([
                  expect.objectContaining({
                    id: 60,
                    parentId: 1,
                    target_id: Number(SEED_TARGET_ID),
                  }),
                  ...(shared
                    ? [
                        expect.objectContaining({
                          id: 61,
                          parentId: 1,
                          target_id: -20,
                        }),
                      ]
                    : []),
                ]),
              },
            ],
          },
        })
      }

      await expectConsumers(true)
      const replacement = await comfyPage.nodeOps.getNodeRefById(REPLACEMENT_ID)
      await comfyPage.subgraph.connectToOutput(replacement, 0, OUTPUT_NAME)
      await expectConsumers(false)
      await comfyPage.canvas.click({ position: EMPTY_CANVAS })
      await comfyPage.keyboard.undo()
      await expectConsumers(true)
      await comfyPage.canvas.click({ position: SECOND_EMPTY_CANVAS })
      await comfyPage.keyboard.redo()
      await expectConsumers(false)
      await comfyPage.page.reload()
      await comfyPage.page.waitForFunction(
        () => window.app && window.app.extensionManager,
      )
      await expect.poll(() => comfyPage.subgraph.isInSubgraph()).toBe(true)
      await expectConsumers(false)
      await expectVisibleLabel(comfyPage, 'INT')
      const target = await comfyPage.nodeOps.getNodeRefById(SEED_TARGET_ID)
      await comfyPage.canvasOps.dragAndDrop(
        await (await target.getInput(0)).getPosition(),
        EMPTY_CANVAS,
      )
      await expectShape(comfyPage, DISPLACED)
      await expectVisibleLabel(comfyPage, RESET_LABEL)
    })

    test('resets the displaced primitive through undo, redo and reload, and passes the new origin through', async ({
      comfyPage,
    }, testInfo) => {
      await comfyPage.workflow.loadWorkflow(WORKFLOW)
      const host = await comfyPage.nodeOps.getNodeRefById(HOST_ID)
      await host.navigateIntoSubgraph()

      // Drag the interior seed wire off, leaving the boundary as the
      // primitive's only link.
      const seedTarget = await comfyPage.nodeOps.getNodeRefById(SEED_TARGET_ID)
      await comfyPage.canvasOps.dragAndDrop(
        await (await seedTarget.getInput(0)).getPosition(),
        EMPTY_CANVAS,
      )
      await expectShape(comfyPage, BOUNDARY_ONLY)

      // Drop a new wire on the occupied boundary output.
      const replacement = await comfyPage.nodeOps.getNodeRefById(REPLACEMENT_ID)
      await comfyPage.subgraph.connectToOutput(replacement, 0, OUTPUT_NAME)
      await testInfo.attach('after-drop.png', {
        body: await comfyPage.page.screenshot(),
        contentType: 'image/png',
      })
      await expectShape(comfyPage, DISPLACED)
      await expectVisibleLabel(comfyPage, RESET_LABEL)
      await expect
        .poll(() => rootConsumerValue(comfyPage))
        .toEqual([`${HOST_ID}:${REPLACEMENT_ID}`, 0])

      await comfyPage.canvas.click({ position: EMPTY_CANVAS })
      await comfyPage.keyboard.undo()
      await expectShape(comfyPage, BOUNDARY_ONLY)

      await comfyPage.canvas.click({ position: SECOND_EMPTY_CANVAS })
      await comfyPage.keyboard.redo()
      await expectShape(comfyPage, DISPLACED)
      await expect
        .poll(() => rootConsumerValue(comfyPage))
        .toEqual([`${HOST_ID}:${REPLACEMENT_ID}`, 0])

      await comfyPage.page.reload()
      await comfyPage.page.waitForFunction(
        () => window.app && window.app.extensionManager,
      )
      await comfyPage.nextFrame()
      // The persisted workflow reopens inside the subgraph the user left.
      await expect.poll(() => comfyPage.subgraph.isInSubgraph()).toBe(true)
      await expectShape(comfyPage, DISPLACED)
      await expectVisibleLabel(comfyPage, RESET_LABEL)
      await expect
        .poll(() => rootConsumerValue(comfyPage))
        .toEqual([`${HOST_ID}:${REPLACEMENT_ID}`, 0])
    })
  },
)
