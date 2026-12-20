import { expect } from '@playwright/test'

import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { expectRegionScreenshot } from '@e2e/fixtures/utils/screenshotRegion'

test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

test.describe(
  'Optional input renders as a hollow circle whatever shape the workflow declares',
  { tag: ['@screenshot', '@node'] },
  () => {
    for (const { name, shape } of [
      { name: 'No shape specified', shape: undefined },
      { name: 'Wrong shape specified', shape: RenderShape.GRID },
      { name: 'Correct shape specified', shape: RenderShape.HollowCircle },
    ]) {
      test(name, async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow(
          'inputs/optional_input_no_shape',
          {
            nodes: {
              5: {
                inputs: [
                  { name: 'required_input', type: 'IMAGE', link: null },
                  { name: 'optional_input', type: 'IMAGE', link: null, shape },
                ],
              },
            },
          },
        )
        await expectRegionScreenshot(
          comfyPage.page,
          await comfyPage.nodeOps.getAllNodeRefs(),
          'optional_input.png',
        )
      })
    }

    test('Force input', async ({ comfyPage }) => {
      test.info().annotations.push({
        type: 'regression',
        description:
          'PR #10704 - forceInput sockets should preserve declaration order',
      })

      await comfyPage.workflow.loadWorkflow('inputs/force_input')

      await expect
        .poll(() =>
          comfyPage.page.evaluate((nodeId) => {
            const node = window.app!.graph.getNodeById(nodeId)
            return node?.inputs.map((input) => input.name)
          }, toNodeId(5)),
        )
        .toEqual(['int_input', 'int_input_widget', 'float_input'])

      await expectRegionScreenshot(
        comfyPage.page,
        await comfyPage.nodeOps.getAllNodeRefs(),
        'force_input.png',
      )
    })

    test('Default input', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('inputs/default_input')
      await expectRegionScreenshot(
        comfyPage.page,
        await comfyPage.nodeOps.getAllNodeRefs(),
        'default_input.png',
      )
    })

    test('Only optional inputs', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('inputs/only_optional_inputs')
      await comfyPage.expectNodeCount(1)
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay),
      ).toBeHidden()

      await expect(
        comfyPage.page.locator('.comfy-multiline-input'),
        'a visible multiline text widget proves the node loaded',
      ).toHaveCount(1)
    })

    test('Old workflow with converted input', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        'inputs/old_workflow_converted_input',
      )

      const linkState = await comfyPage.page.evaluate((nodeId) => {
        const node = window.app!.graph.getNodeById(nodeId)
        if (!node) return null
        const linkIdOf = (name: string) => {
          const slot = node.inputs.findIndex((input) => input.name === name)
          return slot === -1 ? 'missing' : (node.getInputLink(slot)?.id ?? null)
        }
        return { vae: linkIdOf('vae'), strength: linkIdOf('strength') }
      }, toNodeId(1))

      expect(linkState).not.toBeNull()
      expect(linkState!.vae).toBeNull()
      expect(linkState!.strength).toEqual(expect.any(Number))
    })

    test('Renamed converted input', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('inputs/renamed_converted_widget')
      const inputNames = await comfyPage.page.evaluate(
        (nodeId) =>
          window.app!.graph.getNodeById(nodeId)!.inputs.map(({ name }) => name),
        toNodeId(3),
      )

      expect(inputNames).not.toContain('breadth')
    })

    test('slider', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('inputs/simple_slider')
      await expectRegionScreenshot(
        comfyPage.page,
        await comfyPage.nodeOps.getAllNodeRefs(),
        'simple_slider.png',
      )
    })

    test('unknown converted widget', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        'missing/missing_nodes_converted_widget',
      )
      await expectRegionScreenshot(
        comfyPage.page,
        await comfyPage.nodeOps.getAllNodeRefs(),
        'missing_nodes_converted_widget.png',
      )
    })

    test('dynamically added input', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('nodes/single_ksampler', {
        nodes: {
          3: {
            inputs: [
              { name: 'model', type: 'MODEL', link: null },
              { name: 'positive', type: 'CONDITIONING', link: null },
              { name: 'negative', type: 'CONDITIONING', link: null },
              { name: 'latent_image', type: 'LATENT', link: null },
              { name: 'dynamic_input', type: 'FLOAT', link: null },
            ],
          },
        },
      })
      await expectRegionScreenshot(
        comfyPage.page,
        await comfyPage.nodeOps.getAllNodeRefs(),
        'dynamically_added_input.png',
      )
    })
  },
)

test.describe('Renamed converted widget values', { tag: ['@node'] }, () => {
  test('keeps each widget value on its own widget', async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('inputs/renamed_converted_widget')

    const node = await comfyPage.nodeOps.getNodeRefById(toNodeId(3))
    const [width, height, batchSize] = await Promise.all([
      node.getWidgetByName('width'),
      node.getWidgetByName('height'),
      node.getWidgetByName('batch_size'),
    ])

    expect.soft(await width.getValue()).toBe(640)
    expect.soft(await height.getValue()).toBe(768)
    expect.soft(await batchSize.getValue()).toBe(3)
  })
})
