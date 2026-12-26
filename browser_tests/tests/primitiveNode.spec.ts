import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import type { NodeReference } from '@e2e/fixtures/utils/litegraphUtils'
import { expectRegionScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { expect } from '@playwright/test'

test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

test.describe('Primitive Node renderers', { tag: ['@node'] }, () => {
  for (const renderer of [
    { name: 'LiteGraph', tag: '@ui' },
    { name: 'Vue', tag: ['@ui', '@vue-nodes'] },
  ]) {
    test.describe(`${renderer.name} renderer`, { tag: renderer.tag }, () => {
      test('widget and socket coexist through connect and disconnect with the connected value', async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow(
          'primitive/primitive_node_unconnected',
        )
        const primitive = await comfyPage.nodeOps.getNodeRefById(1)
        const ksampler = await comfyPage.nodeOps.getNodeRefById(2)
        const seed = await ksampler.getWidgetByName('seed')

        const output =
          await test.step('Connect the primitive to the sampler seed', async () => {
            const output = await primitive.connectWidget(0, ksampler, 0)
            await output.expectLinkCount(1)
            return output
          })

        await test.step('Edit the primitive and see the connected seed update', async () => {
          const primitiveWidget = await primitive.getWidget(0)
          await primitiveWidget.fillNumber(333)
          await expect.poll(() => primitiveWidget.getValue()).toBe(333)
          await expect.poll(() => seed.getValue()).toBe(333)
        })

        await test.step('Disconnect the seed and keep its last connected value', async () => {
          await seed.disconnect()
          await output.expectLinkCount(0)
          if (comfyPage.isVueNodes) {
            await expect(
              comfyPage.vueNodes
                .getNodeLocator(ksampler.id)
                .getByRole('spinbutton', { name: 'seed', exact: true }),
            ).toHaveValue('333')
          } else {
            const restoredSeed = await ksampler.getWidgetByName('seed')
            await expect.poll(() => restoredSeed.getValue()).toBe(333)
            await restoredSeed.fillNumber(444)
            await expect.poll(() => restoredSeed.getValue()).toBe(444)
          }
        })
      })
    })
  }
})

test.describe('Primitive Node', { tag: ['@screenshot', '@node'] }, () => {
  test('Can load with correct size', async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('primitive/primitive_node')
    await expectRegionScreenshot(
      comfyPage.page,
      await comfyPage.nodeOps.getAllNodeRefs(),
      'primitive_node.png',
    )
  })

  test('Can connect to widget without restoring a stale value', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow(
      'primitive/primitive_node_unconnected',
    )
    const primitiveNode: NodeReference =
      await comfyPage.nodeOps.getNodeRefById(1)
    const ksamplerNode: NodeReference =
      await comfyPage.nodeOps.getNodeRefById(2)
    await primitiveNode.connectWidget(0, ksamplerNode, 0)
    const primitiveWidget = await primitiveNode.getWidget(0)
    expect(await primitiveWidget.getValue()).toBe(0)
    await expectRegionScreenshot(
      comfyPage.page,
      await comfyPage.nodeOps.getAllNodeRefs(),
      'primitive_node_connected.png',
    )
  })

  test('Can connect to dom widget', async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow(
      'primitive/primitive_node_unconnected_dom_widget',
    )
    const primitiveNode: NodeReference =
      await comfyPage.nodeOps.getNodeRefById(1)
    const clipEncoderNode: NodeReference =
      await comfyPage.nodeOps.getNodeRefById(2)
    await primitiveNode.connectWidget(0, clipEncoderNode, 0)
    await comfyPage.canvasOps.moveMouseToEmptyArea()
    await expectRegionScreenshot(
      comfyPage.page,
      await comfyPage.nodeOps.getAllNodeRefs(),
      'primitive_node_connected_dom_widget.png',
    )
  })

  test('Can connect to static primitive node', async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow(
      'primitive/static_primitive_unconnected',
    )
    const primitiveNode: NodeReference =
      await comfyPage.nodeOps.getNodeRefById(1)
    const ksamplerNode: NodeReference =
      await comfyPage.nodeOps.getNodeRefById(2)
    await primitiveNode.connectWidget(0, ksamplerNode, 0)
    await expectRegionScreenshot(
      comfyPage.page,
      await comfyPage.nodeOps.getAllNodeRefs(),
      'static_primitive_connected.png',
    )
  })

  test('Preserves combo options with a stale slot locator after refreshing node definitions', async ({
    comfyPage,
  }) => {
    async function getPrimitiveComboState() {
      return comfyPage.page.evaluate(() => {
        const primitive = window.app!.graph.nodes.find(
          (node) => node.type === 'PrimitiveNode',
        )
        const widget = primitive?.widgets?.[0]
        const values = widget?.options.values
        return {
          isArray: Array.isArray(values),
          length: Array.isArray(values) ? values.length : 0,
          includesEuler: Array.isArray(values)
            ? values.includes('euler')
            : false,
          value: widget?.value,
        }
      })
    }

    await comfyPage.workflow.loadWorkflow(
      'primitive/primitive_combo_sampler_name',
    )

    await expect.poll(getPrimitiveComboState).toMatchObject({
      isArray: true,
      includesEuler: true,
      value: 'euler',
    })
    const before = await getPrimitiveComboState()
    expect(before.length).toBeGreaterThan(0)

    // Simulates a stale slot-widget reference (e.g. left over from a node
    // definition reload) by dropping every field except `name`, then
    // confirms refreshComboInNodes() re-resolves it without losing state.
    async function staleifyPrimitiveOutputWidget() {
      return comfyPage.page.evaluate(() => {
        const primitive = window.app!.graph.nodes.find(
          (node) => node.type === 'PrimitiveNode',
        )
        const output = primitive?.outputs[0]
        if (!output?.widget) throw new Error('Expected primitive output widget')

        output.widget = { name: output.widget.name }
      })
    }

    await staleifyPrimitiveOutputWidget()
    await comfyPage.page.evaluate(() => window.app!.refreshComboInNodes())

    const after = await getPrimitiveComboState()
    expect(after).toMatchObject({
      isArray: true,
      includesEuler: true,
      value: 'euler',
    })
    expect(after.length).toBeGreaterThan(0)
  })

  test.describe('with the Top menu', () => {
    test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Top' } })

    test('Report missing nodes when connect to missing node', async ({
      comfyPage,
    }) => {
      await comfyPage.settings.setSetting(
        'Comfy.RightSidePanel.ShowErrorsTab',
        true,
      )
      await comfyPage.workflow.loadWorkflow(
        'primitive/primitive_node_connect_missing_node',
      )
      const errorOverlay = comfyPage.page.getByTestId(
        TestIds.dialogs.errorOverlay,
      )
      await expect(errorOverlay).toBeVisible()
    })
  })
})

test.describe(
  'Primitive Node forced inputs',
  { tag: ['@node', '@vue-nodes'] },
  () => {
    test('Can serialize to forced inputs', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        'primitive/primitive_node_force_input',
      )
      const input = comfyPage.vueNodes
        .getNodeByTitle('Primitive')
        .getByRole('spinbutton', { name: 'value', exact: true })
      await expect(input).toHaveValue('3')

      await input.fill('5')
      await input.blur()

      await expect
        .poll(
          async () =>
            Object.values(
              await comfyPage.workflow.getExportedWorkflow({ api: true }),
            ).find((entry) => entry.class_type === 'DevToolsNodeWithForceInput')
              ?.inputs.int_input,
          { message: 'Serialized prompt has primitive value' },
        )
        .toBe(5)
    })
  },
)

test.describe(
  'Primitive Node image upload admission',
  { tag: ['@canvas', '@node', '@widget'] },
  () => {
    test('Gives the image upload button no input socket', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('widgets/load_image_widget')
      const [loadImageNode] =
        await comfyPage.nodeOps.getNodeRefsByType('LoadImage')

      await expect(loadImageNode.getInputByName('upload')).rejects.toThrow(
        'Input "upload" not found',
      )
    })

    test('Does not attach to an upload socket saved by an older version', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'widgets/load_image_widget_upload_socket',
      )
      const [loadImageNode] =
        await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
      const uploadInput = await loadImageNode.getInputByName('upload')
      const beforeNodeIds = (await comfyPage.nodeOps.getAllNodeRefs()).map(
        ({ id }) => id,
      )

      const { x, y } = await uploadInput.getPosition()
      await comfyPage.page.mouse.dblclick(x, y, { delay: 5 })
      await comfyPage.nextFrame()

      expect(
        (await comfyPage.nodeOps.getAllNodeRefs()).map(({ id }) => id),
      ).toEqual(beforeNodeIds)
    })
  },
)
