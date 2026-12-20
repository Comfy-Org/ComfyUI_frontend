import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import type { NodeReference } from '@e2e/fixtures/utils/litegraphUtils'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

const KSAMPLER_ID = '3'
const EMPTY_LATENT_ID = '5'
const POSITIVE_CLIP_ID = '6'

const PROMOTED_WIDGET_NAMES = ['text', 'seed', 'width', 'height'] as const

async function buildBaselineSubgraph(comfyPage: ComfyPage): Promise<string> {
  await comfyPage.workflow.loadWorkflow('default')

  await comfyPage.page.keyboard.down('Control')
  try {
    for (const id of [KSAMPLER_ID, EMPTY_LATENT_ID, POSITIVE_CLIP_ID]) {
      const node = await comfyPage.nodeOps.getNodeRefById(id)
      await node.click('title')
    }
  } finally {
    await comfyPage.page.keyboard.up('Control')
    await comfyPage.nextFrame()
  }

  const subgraphNodeId = await comfyPage.subgraph.convertSelectionToSubgraph()

  await comfyPage.vueNodes.enterSubgraph(subgraphNodeId)
  const emptyLatent = comfyPage.vueNodes.getNodeLocator(EMPTY_LATENT_ID)
  await comfyPage.subgraph.promoteWidget(emptyLatent, 'width')
  await comfyPage.subgraph.promoteWidget(emptyLatent, 'height')
  await comfyPage.subgraph.exitViaBreadcrumb()

  await expectSingleRenderedWidgetOfEach(comfyPage, subgraphNodeId)
  return subgraphNodeId
}

function widgetLocators(comfyPage: ComfyPage, subgraphNodeId: string) {
  const node = comfyPage.vueNodes.getNodeLocator(subgraphNodeId)
  return PROMOTED_WIDGET_NAMES.map(
    (name) => [name, node.getByLabel(name, { exact: true })] as const,
  )
}

async function expectSingleRenderedWidgetOfEach(
  comfyPage: ComfyPage,
  subgraphNodeId: string,
) {
  for (const [name, locator] of widgetLocators(comfyPage, subgraphNodeId)) {
    await expect(
      locator,
      `"${name}" widget should render exactly once`,
    ).toHaveCount(1)
  }
}

test.describe(
  'Subgraph promoted widget duplication on rewire (PM-1328 / PM-1253 / PM-1254)',
  { tag: ['@subgraph', '@widget', '@vue-nodes'] },
  () => {
    test.use({ initialSettings: { 'Comfy.Canvas.SelectionToolbox': true } })

    test.describe('Interior rewire (rebinding the link behind the promoted widget)', () => {
      test('keeps sibling promoted widgets rendered exactly once on the subgraph host', async ({
        comfyPage,
      }) => {
        const subgraphNodeId = await buildBaselineSubgraph(comfyPage)

        await comfyPage.vueNodes.enterSubgraph(subgraphNodeId)
        const [interiorClip] = await comfyPage.nodeOps.getNodeRefsByType(
          'CLIPTextEncode',
          true,
        )
        await comfyPage.subgraph.rebindPromotedInput(interiorClip, 'text')
        await comfyPage.subgraph.exitViaBreadcrumb()

        await expectSingleRenderedWidgetOfEach(comfyPage, subgraphNodeId)
      })

      test('undo restores exactly one of each promoted widget', async ({
        comfyPage,
      }) => {
        const subgraphNodeId = await buildBaselineSubgraph(comfyPage)

        await comfyPage.vueNodes.enterSubgraph(subgraphNodeId)
        const [interiorClip] = await comfyPage.nodeOps.getNodeRefsByType(
          'CLIPTextEncode',
          true,
        )
        await comfyPage.subgraph.rebindPromotedInput(interiorClip, 'text')
        await comfyPage.subgraph.exitViaBreadcrumb()

        await comfyPage.keyboard.undo()
        await comfyPage.nextFrame()

        await expectSingleRenderedWidgetOfEach(comfyPage, subgraphNodeId)
      })
    })

    test.describe("External boundary wire (new node onto the host node's promoted widget socket)", () => {
      test('keeps sibling promoted widgets rendered exactly once on the subgraph host', async ({
        comfyPage,
      }) => {
        const subgraphNodeId = await buildBaselineSubgraph(comfyPage)

        const subgraphNodeRef: NodeReference =
          await comfyPage.nodeOps.getNodeRefById(subgraphNodeId)
        const textWidgetIndex = (await subgraphNodeRef.getWidgetByName('text'))
          .index

        const source: NodeReference = await comfyPage.nodeOps.addNode(
          'PrimitiveNode',
          {},
          { x: 100, y: 800 },
        )
        await comfyPage.nextFrame()

        await source.connectWidget(0, subgraphNodeRef, textWidgetIndex)
        await comfyPage.nextFrame()

        await expectSingleRenderedWidgetOfEach(comfyPage, subgraphNodeId)
      })

      test('undo keeps rendered promoted widgets consistent with the host model', async ({
        comfyPage,
      }) => {
        const subgraphNodeId = await buildBaselineSubgraph(comfyPage)

        const subgraphNodeRef: NodeReference =
          await comfyPage.nodeOps.getNodeRefById(subgraphNodeId)
        const textWidgetIndex = (await subgraphNodeRef.getWidgetByName('text'))
          .index

        const source: NodeReference = await comfyPage.nodeOps.addNode(
          'PrimitiveNode',
          {},
          { x: 100, y: 800 },
        )
        await comfyPage.nextFrame()
        await source.connectWidget(0, subgraphNodeRef, textWidgetIndex)
        await comfyPage.nextFrame()

        await comfyPage.keyboard.undo()
        await comfyPage.nextFrame()

        const modelWidgetNames = await comfyPage.page.evaluate((id) => {
          const node = window.app!.canvas.graph!.getNodeById(id)
          return node
            ? (node.widgets?.map((widget) => widget.name) ?? [])
            : null
        }, toNodeId(subgraphNodeId))

        expect(modelWidgetNames, 'host node should survive undo').not.toBeNull()
        expect(
          new Set(modelWidgetNames).size,
          'model should hold no duplicate widgets',
        ).toBe(modelWidgetNames!.length)

        for (const [name, locator] of widgetLocators(
          comfyPage,
          subgraphNodeId,
        )) {
          const expected = modelWidgetNames!.includes(name) ? 1 : 0
          await expect(
            locator,
            `"${name}" should render ${expected === 1 ? 'exactly once' : 'not at all'}`,
          ).toHaveCount(expected)
        }
      })
    })
  },
)
