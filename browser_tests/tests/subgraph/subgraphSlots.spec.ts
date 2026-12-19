import { expect } from '@playwright/test'
import { readFileSync } from 'fs'
import { resolve } from 'path'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { SubgraphHelper } from '@e2e/fixtures/helpers/SubgraphHelper'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  expectSlotsWithinBounds,
  measureNodeSlotOffsets,
} from '@e2e/fixtures/utils/slotBoundsUtil'
import { expectRegionScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'

const RENAMED_INPUT_NAME = 'renamed_input'
const RENAMED_SLOT_NAME = 'renamed_slot_name'
const SECOND_RENAMED_NAME = 'second_renamed_name'
const RENAMED_LABEL = 'my_seed'

test.describe('Subgraph Slots', { tag: ['@slow', '@subgraph'] }, () => {
  test.use({
    initialSettings: {
      'Comfy.UseNewMenu': 'Disabled',
      'Comfy.NodeSearchBoxImpl': 'v1 (legacy)',
    },
  })

  test.describe('I/O Slot Management', () => {
    test('Can add input slots to subgraph', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialCount = await comfyPage.subgraph.getSlotCount('input')
      const vaeEncodeNodes = await comfyPage.nodeOps.getNodeRefsByType(
        'VAEEncode',
        true,
      )
      expect(
        vaeEncodeNodes.length,
        'Expected at least one VAEEncode node',
      ).toBeGreaterThan(0)
      const [vaeEncodeNode] = vaeEncodeNodes

      await comfyPage.subgraph.connectFromInput(vaeEncodeNode, 0)
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotCount('input'))
        .toBe(initialCount + 1)
    })

    test('Can add output slots to subgraph', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialCount = await comfyPage.subgraph.getSlotCount('output')
      const vaeEncodeNodes = await comfyPage.nodeOps.getNodeRefsByType(
        'VAEEncode',
        true,
      )
      expect(
        vaeEncodeNodes.length,
        'Expected at least one VAEEncode node',
      ).toBeGreaterThan(0)
      const [vaeEncodeNode] = vaeEncodeNodes

      await comfyPage.subgraph.connectToOutput(vaeEncodeNode, 0)
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotCount('output'))
        .toBe(initialCount + 1)
    })

    test('Can remove input slots from subgraph', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialCount = await comfyPage.subgraph.getSlotCount('input')
      expect(initialCount).toBeGreaterThan(0)

      await comfyPage.subgraph.removeSlot('input')
      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotCount('input'))
        .toBe(initialCount - 1)
    })

    test.describe('Input wired to several inner slots', () => {
      test.beforeEach(async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow('subgraphs/subgraph-input-fanout')
        const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
        await subgraphNode.navigateIntoSubgraph()
      })

      test('Removing an input slot disconnects every link it has', async ({
        comfyPage,
      }) => {
        expect(await comfyPage.subgraph.getSlotCount('input')).toBe(1)
        expect(await comfyPage.subgraph.getInteriorLinkCounts()).toEqual({
          ioLinks: 3,
          connectedInputs: 3,
        })

        await comfyPage.subgraph.removeSlot('input')
        await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
        await comfyPage.nextFrame()

        await expect
          .poll(() => comfyPage.subgraph.getSlotCount('input'))
          .toBe(0)
        expect(await comfyPage.subgraph.getInteriorLinkCounts()).toEqual({
          ioLinks: 0,
          connectedInputs: 0,
        })

        await expect(
          comfyPage.page.evaluate(() => window.app!.graphToPrompt()),
        ).resolves.toBeTruthy()
      })
    })

    test('Can remove output slots from subgraph', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialCount = await comfyPage.subgraph.getSlotCount('output')
      expect(initialCount).toBeGreaterThan(0)

      await comfyPage.subgraph.removeSlot('output')
      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotCount('output'))
        .toBe(initialCount - 1)
    })

    test('Can rename an input slot from the context menu', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialInputLabel = await comfyPage.subgraph.getSlotLabel('input')

      await comfyPage.subgraph.rightClickInputSlot(initialInputLabel!)
      await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeVisible()
      await comfyPage.nodeOps.promptDialogInput.fill(RENAMED_INPUT_NAME)
      await comfyPage.page.keyboard.press('Enter')

      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotLabel('input'))
        .toBe(RENAMED_INPUT_NAME)
    })

    test('Can rename input slots via double-click', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialInputLabel = await comfyPage.subgraph.getSlotLabel('input')

      await comfyPage.subgraph.doubleClickInputSlot(initialInputLabel!)

      await comfyPage.nodeOps.promptDialogInput.waitFor({
        state: 'visible',
      })
      await comfyPage.nodeOps.promptDialogInput.fill(RENAMED_INPUT_NAME)
      await comfyPage.page.keyboard.press('Enter')

      // Force re-render
      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotLabel('input'))
        .toBe(RENAMED_INPUT_NAME)
    })

    test('Can rename output slots via double-click', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialOutputLabel = await comfyPage.subgraph.getSlotLabel('output')

      await comfyPage.subgraph.doubleClickOutputSlot(initialOutputLabel!)

      await comfyPage.nodeOps.promptDialogInput.waitFor({
        state: 'visible',
      })
      const renamedOutputName = 'renamed_output'
      await comfyPage.nodeOps.promptDialogInput.fill(renamedOutputName)
      await comfyPage.page.keyboard.press('Enter')

      // Force re-render
      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotLabel('output'))
        .toBe(renamedOutputName)
    })

    test('Right-click context menu still works alongside double-click', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialInputLabel = await comfyPage.subgraph.getSlotLabel('input')

      // Test that right-click still works for renaming
      await comfyPage.subgraph.rightClickInputSlot(initialInputLabel!)
      await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')

      await comfyPage.nodeOps.promptDialogInput.waitFor({
        state: 'visible',
      })
      const rightClickRenamedName = 'right_click_renamed'
      await comfyPage.nodeOps.promptDialogInput.fill(rightClickRenamedName)
      await comfyPage.page.keyboard.press('Enter')

      // Force re-render
      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotLabel('input'))
        .toBe(rightClickRenamedName)
    })

    test('Can double-click on slot label text to rename', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialInputLabel = await comfyPage.subgraph.getSlotLabel('input')
      await comfyPage.subgraph.inputPanel
        .getByText(initialInputLabel!, { exact: true })
        .dblclick()

      await expect(comfyPage.nodeOps.promptDialogInput).toBeVisible()
      const labelClickRenamedName = 'label_click_renamed'
      await comfyPage.nodeOps.promptDialogInput.fill(labelClickRenamedName)
      await comfyPage.page.keyboard.press('Enter')

      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotLabel('input'))
        .toBe(labelClickRenamedName)
    })
  })

  test.describe('Subgraph Slot Rename Dialog', () => {
    test('Shows current slot label (not stale) in rename dialog', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialInputLabel = await comfyPage.subgraph.getSlotLabel('input')
      if (initialInputLabel === null) {
        throw new Error(
          'Expected subgraph to have an input slot label for rightClickInputSlot',
        )
      }

      await comfyPage.subgraph.rightClickInputSlot(initialInputLabel)
      await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeVisible()
      await comfyPage.nodeOps.promptDialogInput.fill('')
      await comfyPage.nodeOps.promptDialogInput.fill(RENAMED_SLOT_NAME)
      await comfyPage.page.keyboard.press('Enter')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeHidden()

      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() =>
          comfyPage.page.evaluate(() => {
            const graph = window.app!.canvas.graph
            if (!graph || !('inputNode' in graph)) return null
            return graph.inputs.at(0)?.label || null
          }),
        )
        .toBe(RENAMED_SLOT_NAME)

      await comfyPage.subgraph.rightClickInputSlot()
      await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeVisible()

      await expect(comfyPage.nodeOps.promptDialogInput).toHaveValue(
        RENAMED_SLOT_NAME,
      )

      await comfyPage.nodeOps.promptDialogInput.fill('')
      await comfyPage.nodeOps.promptDialogInput.fill(SECOND_RENAMED_NAME)
      await comfyPage.page.keyboard.press('Enter')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeHidden()

      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await expect
        .poll(() => comfyPage.subgraph.getSlotLabel('input'))
        .toBe(SECOND_RENAMED_NAME)
    })

    test('Shows current output slot label in rename dialog', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('2')
      await subgraphNode.navigateIntoSubgraph()

      const initialOutputLabel = await comfyPage.subgraph.getSlotLabel('output')
      if (initialOutputLabel === null) {
        throw new Error(
          'Expected subgraph to have an output slot label for rightClickOutputSlot',
        )
      }

      await comfyPage.subgraph.rightClickOutputSlot(initialOutputLabel)
      await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeVisible()
      await comfyPage.nodeOps.promptDialogInput.fill('')
      await comfyPage.nodeOps.promptDialogInput.fill(RENAMED_SLOT_NAME)
      await comfyPage.page.keyboard.press('Enter')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeHidden()

      await comfyPage.canvas.click({ position: { x: 100, y: 100 } })
      await comfyPage.nextFrame()

      await comfyPage.subgraph.rightClickOutputSlot()
      await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeVisible()

      await expect(comfyPage.nodeOps.promptDialogInput).toHaveValue(
        RENAMED_SLOT_NAME,
      )
    })
  })

  test.describe(
    'Subgraph input slot rename propagation',
    { tag: '@vue-nodes' },
    () => {
      test.use({
        initialSettings: {
          'Comfy.UseNewMenu': 'Disabled',
          'Comfy.NodeSearchBoxImpl': 'v1 (legacy)',
          'Comfy.VueNodes.Enabled': false,
        },
      })

      test('Renaming a subgraph input slot updates the widget label on the parent node', async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow(
          'subgraphs/test-values-input-subgraph',
        )

        const subgraphNodeId = toNodeId(19)
        const disconnected = await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.canvas.graph!.getNodeById(nodeId)
          if (!node) return false

          const seedInputIndex = node.inputs.findIndex(
            (input) => input.name === 'seed',
          )
          return node.disconnectInput(seedInputIndex)
        }, subgraphNodeId)
        expect(
          disconnected,
          'Expected the parent seed input to disconnect',
        ).toBe(true)
        await comfyPage.nextFrame()

        await comfyPage.subgraph.enterSubgraphWithFallback('19')

        let seedSlotName: string | null = null
        await expect
          .poll(async () => {
            seedSlotName = await comfyPage.page.evaluate(() => {
              const graph = window.app!.canvas.graph
              if (!graph) return null
              const inputs = (graph as { inputs?: Array<{ name: string }> })
                .inputs
              return (
                inputs?.find((input) => input.name.includes('seed'))?.name ??
                null
              )
            })
            return seedSlotName
          })
          .not.toBeNull()

        await comfyPage.subgraph.rightClickInputSlot(seedSlotName!)
        await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')

        await expect(comfyPage.nodeOps.promptDialogInput).toBeVisible()
        await comfyPage.nodeOps.promptDialogInput.fill('')
        await comfyPage.nodeOps.promptDialogInput.fill(RENAMED_LABEL)
        await comfyPage.page.keyboard.press('Enter')
        await expect(comfyPage.nodeOps.promptDialogInput).toBeHidden()

        await comfyPage.subgraph.exitViaBreadcrumb()
        await comfyPage.vueNodes.setEnabled(true)

        const subgraphNodeAfter = comfyPage.vueNodes.getNodeLocator('19')
        await expect(subgraphNodeAfter).toBeVisible()

        await expect
          .poll(() =>
            comfyPage.page.evaluate((nodeId) => {
              const node = window.app!.canvas.graph!.getNodeById(nodeId)
              if (!node) return null
              const widget = node.widgets?.find((entry: { name: string }) =>
                entry.name.includes('seed'),
              )
              return widget?.label || widget?.name || null
            }, subgraphNodeId),
          )
          .toBe(RENAMED_LABEL)

        const seedWidgetAfter = subgraphNodeAfter
          .getByTestId('widget-layout-field-label')
          .filter({ hasText: new RegExp(`^${RENAMED_LABEL}$`) })
        await expect(seedWidgetAfter).toBeVisible()
        await SubgraphHelper.expectWidgetBelowHeader(
          subgraphNodeAfter,
          seedWidgetAfter,
        )
      })
    },
  )

  test.describe('Subgraph IO panel port menu', { tag: '@vue-nodes' }, () => {
    test('Right-clicking a promoted widget renames its port', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-two-hosts-three-promoted-widgets',
      )
      await fitToViewInstant(comfyPage)
      await comfyPage.vueNodes.enterSubgraph('12')

      await test.step('Open the port menu from the widget', async () => {
        await comfyPage.subgraph
          .inputWidget('text_1')
          .click({ button: 'right' })
        await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')
      })

      await test.step('Rename the port in the prompt', async () => {
        await comfyPage.nodeOps.fillPromptDialog('renamed_text')
        await expect(
          comfyPage.subgraph.inputPorts.and(
            comfyPage.page.getByLabel('renamed_text', { exact: true }),
          ),
        ).toBeAttached()
      })
    })
  })

  test.describe('Subgraph promoted widget-input slot position', () => {
    test('Promoted text widget slot is positioned at widget row, not header', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-promoted-text-widget',
      )

      await expect
        .poll(async () => {
          const result = await SubgraphHelper.getTextSlotPosition(
            comfyPage.page,
            '11',
          )
          return result?.hasPos && result.posY! > result.titleHeight
        })
        .toBe(true)
    })

    test('Slot position remains correct after renaming subgraph input label', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-promoted-text-widget',
      )

      await expect
        .poll(async () => {
          const result = await SubgraphHelper.getTextSlotPosition(
            comfyPage.page,
            '11',
          )
          return result?.hasPos && result.posY! > result.titleHeight
        })
        .toBe(true)

      const before = await SubgraphHelper.getTextSlotPosition(
        comfyPage.page,
        '11',
      )

      const subgraphNode = await comfyPage.nodeOps.getNodeRefById('11')
      await subgraphNode.navigateIntoSubgraph()

      const initialLabel = await comfyPage.page.evaluate(() => {
        const graph = window.app!.canvas.graph
        if (!graph || !('inputNode' in graph)) return null
        const textInput = graph.inputs.find(
          (input: { type: string }) => input.type === 'STRING',
        )
        return textInput?.label || textInput?.name || null
      })
      if (!initialLabel)
        throw new Error('Could not find STRING input in subgraph')

      await comfyPage.subgraph.rightClickInputSlot(initialLabel)
      await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')

      await expect(comfyPage.nodeOps.promptDialogInput).toBeVisible()
      await comfyPage.nodeOps.promptDialogInput.fill('')
      await comfyPage.nodeOps.promptDialogInput.fill('my_custom_prompt')
      await comfyPage.page.keyboard.press('Enter')
      await expect(comfyPage.nodeOps.promptDialogInput).toBeHidden()

      await comfyPage.subgraph.exitViaBreadcrumb()

      await expect
        .poll(async () => {
          const result = await SubgraphHelper.getTextSlotPosition(
            comfyPage.page,
            '11',
          )
          return (
            result?.hasPos &&
            result.posY! > result.titleHeight &&
            result.widgetName === before!.widgetName
          )
        })
        .toBe(true)
    })
  })

  test.describe('Subgraph slot alignment after LG layout scale', () => {
    test(
      'slot positions stay within node bounds after loading LG workflow',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        const SLOT_BOUNDS_MARGIN = 20

        const workflowPath = resolve(
          import.meta.dirname,
          '../../assets/subgraphs/basic-subgraph.json',
        )
        const workflow = JSON.parse(
          readFileSync(workflowPath, 'utf-8'),
        ) as ComfyWorkflowJSON
        workflow.extra = {
          ...workflow.extra,
          workflowRendererVersion: 'LG',
        }

        await comfyPage.page.evaluate(async (wf) => {
          await window.app!.loadGraphData(wf, true, true, null, {
            openSource: 'template',
          })
        }, workflow)
        await comfyPage.nextFrame()

        await comfyPage.page.locator('[data-slot-key]').first().waitFor()

        await expect
          .poll(() =>
            comfyPage.page.evaluate(
              () =>
                window.app!.graph._nodes.filter((n) => n.isSubgraphNode())
                  .length,
            ),
          )
          .toBeGreaterThan(0)

        const nodeIds = await comfyPage.page.evaluate(() =>
          window
            .app!.graph._nodes.filter((n) => n.isSubgraphNode())
            .map((n) => String(n.id)),
        )

        for (const nodeId of nodeIds) {
          let data: Awaited<ReturnType<typeof measureNodeSlotOffsets>> = null
          await expect
            .poll(async () => {
              data = await measureNodeSlotOffsets(comfyPage.page, nodeId)
              return data
            })
            .not.toBeNull()
          expectSlotsWithinBounds(data!, SLOT_BOUNDS_MARGIN, `Node ${nodeId}`)
        }
      },
    )
  })
})

test(
  'link interactions',
  { tag: ['@vue-nodes', '@subgraph', '@screenshot'] },
  async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
    await comfyPage.vueNodes.enterSubgraph('2')

    const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
    const seedSlot = ksampler.getSlot('seed')
    const seedIOSlot = await comfyPage.subgraph.getInputSlot('seed')

    await test.step('Make second INT typed connection', async () => {
      await seedSlot.dragTo(comfyPage.subgraph.addInputSocket)
      const isConnected = () => comfyPage.vueNodes.isSlotConnected(seedSlot)
      await expect.poll(isConnected).toBe(true)
    })

    const portNames = () =>
      comfyPage.subgraph.inputPorts.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('aria-label')),
      )
    const inputLinkCounts = () =>
      comfyPage.page.evaluate(() =>
        app!.canvas.subgraph?.inputs.map(({ name, linkIds }) => ({
          name,
          links: linkIds.length,
        })),
      )
    const twoLinkPorts = await portNames()
    const twoLinkInputs = await inputLinkCounts()

    const stepsSlot = ksampler.getSlot('steps')

    await test.step('Node -> I/O hover effect', async () => {
      await stepsSlot.hover()
      await stepsSlot.click({ trial: true })
      await comfyPage.page.mouse.down()
      const seedPos = await seedIOSlot.getPosition()
      await comfyPage.page.mouse.move(seedPos.x, seedPos.y)

      const { subgraph } = comfyPage
      await expect(
        subgraph.inputPort('positive'),
        'an incompatible input dims while an INT link is dragged',
      ).toHaveCSS('opacity', '0.4')
      await expect(
        subgraph.inputPort('seed'),
        'a compatible input stays fully visible',
      ).toHaveCSS('opacity', '1')
      await expectRegionScreenshot(
        comfyPage.page,
        [
          subgraph.inputSocket('positive'),
          subgraph.inputSocket('seed'),
          subgraph.addInputSocket,
        ],
        'vue-io-highlight.png',
        { padding: 6 },
      )

      await stepsSlot.hover()
      await comfyPage.page.mouse.up()
    })

    await ksampler.title.hover()

    const slotParent = ksampler.getWidgetSlotContainer('steps')
    await expect(slotParent, 'unconnected slot is hidden').toHaveCSS(
      'opacity',
      '0',
    )

    await test.step('Connect I/O to node with snap', async () => {
      const hasSnap = () =>
        comfyPage.page.evaluate(() => !!app!.canvas._highlight_pos)
      expect(await hasSnap()).toBe(false)

      const emptySlotPos = await seedIOSlot.getOpenSlotPosition()
      await comfyPage.page.mouse.move(emptySlotPos.x, emptySlotPos.y)
      await comfyPage.page.mouse.down()
      const { width, height } = (await stepsSlot.boundingBox())!
      await stepsSlot.hover({ position: { x: (width * 3) / 4, y: height / 2 } })
      await expect.poll(hasSnap).toBe(true)
      await comfyPage.page.mouse.up()

      await ksampler.title.hover()
    })

    await expect(slotParent, 'connected slot is visible').not.toHaveCSS(
      'opacity',
      '0',
    )

    await test.step('Can disconnect link by right click', async () => {
      const stepsIOSlot = await comfyPage.subgraph.getInputSlot('steps')
      const { x, y } = await stepsIOSlot.getPosition()
      await comfyPage.page.mouse.click(x, y, { button: 'right' })
      await comfyPage.contextMenu.clickMenuItemExact('Remove Slot')

      await expect(slotParent).toHaveCSS('opacity', '0')

      await expect.poll(portNames).toEqual(twoLinkPorts)
      await expect.poll(inputLinkCounts).toEqual(twoLinkInputs)
    })
  },
)
