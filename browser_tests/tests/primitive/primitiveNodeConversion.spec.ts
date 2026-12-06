import {
  comfyExpect as expect,
  comfyPageFixture as baseTest
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { WidgetSelectDefaultFixture } from '@e2e/fixtures/components/WidgetSelectDefault'
import { primitiveComboNodeDef } from '@e2e/fixtures/data/primitiveComboNodeDef'
import { routeObjectInfoFromSetupApi } from '@e2e/fixtures/utils/objectInfo'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

async function comfyKSamplerOptions(comfyPage: ComfyPage, input: string) {
  return comfyPage.page.evaluate(
    ([id, name]) => {
      const values = window
        .app!.graph.getNodeById(id)
        ?.widgets?.find((widget) => widget.name === name)?.options.values
      if (!Array.isArray(values)) throw new Error(`KSampler has no ${name}`)
      return values.map(String)
    },
    [toNodeId(2), input] as const
  )
}

const test = baseTest.extend({
  page: async ({ page }, use) => {
    const unrouteObjectInfo = await routeObjectInfoFromSetupApi(
      page,
      (objectInfo) => {
        objectInfo.PrimitiveCombo = primitiveComboNodeDef
      }
    )
    try {
      await use(page)
    } finally {
      await unrouteObjectInfo()
    }
  }
})

const workflow = 'primitive/legacy_primitive_nodes'
const convertOne = 'Convert to Typed Core Primitive'
const convertAll = 'Convert All Primitive Nodes to Typed Core Primitives'

test.describe(
  'Legacy Primitive node conversion',
  { tag: ['@vue-nodes', '@node', '@oss'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(workflow)
    })

    test('Converts one Primitive node from its menu and undoes it', async ({
      comfyPage
    }) => {
      const { links } = await comfyPage.workflow.getExportedWorkflow()
      const seed = comfyPage.vueNodes.getNodeLocator('10')
      await seed.click()
      await comfyPage.contextMenu.openFor(seed)
      await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      await comfyPage.contextMenu.clickMenuItemExact(convertOne)

      await expect
        .poll(async () => {
          const exported = await comfyPage.workflow.getExportedWorkflow()
          return exported.nodes.find((node) => node.id === 10)
        })
        .toMatchObject({
          type: 'SeedNode',
          widgets_values: [123456, 'randomize']
        })
      const converted = await comfyPage.workflow.getExportedWorkflow()
      expect(converted.links).toEqual(links)

      await comfyPage.keyboard.undo()
      await expect
        .poll(async () => {
          const restored = await comfyPage.workflow.getExportedWorkflow()
          return restored.nodes.find((node) => node.id === 10)?.type
        })
        .toBe('PrimitiveNode')
    })

    test('Converts every eligible Primitive node from the canvas menu in one undo step', async ({
      comfyPage
    }) => {
      const promptValues = () =>
        comfyPage.page.evaluate(async () => {
          const { output } = await window.app!.graphToPrompt()
          const resolve = (value: unknown) => {
            if (!Array.isArray(value)) return value
            const { inputs } = output[String(value[0])]
            return inputs.value ?? inputs.seed
          }
          return Object.fromEntries(
            ['2', '3', '4'].map((id) => [
              id,
              Object.fromEntries(
                Object.entries(output[id].inputs).map(([name, value]) => [
                  name,
                  resolve(value)
                ])
              )
            ])
          )
        })
      const before = await promptValues()
      const { links } = await comfyPage.workflow.getExportedWorkflow()
      await comfyPage.canvasOps.rightClick(1150, 250)
      await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      await comfyPage.contextMenu.clickLitegraphMenuItem(convertAll)

      await expect(
        comfyPage.toast.withText(
          'Converted 5 Primitive nodes to core primitives'
        )
      ).toBeVisible()
      const converted = await comfyPage.workflow.getExportedWorkflow()
      const byId = Object.fromEntries(
        converted.nodes.map((node) => [
          node.id,
          { type: node.type, widgets_values: node.widgets_values }
        ])
      )
      expect(byId).toMatchObject({
        10: { type: 'SeedNode', widgets_values: [123456, 'randomize'] },
        11: { type: 'PrimitiveInt', widgets_values: [20, 'fixed'] },
        12: { type: 'PrimitiveFloat', widgets_values: [7.5] },
        13: {
          type: 'PrimitiveCombo',
          widgets_values: ['euler', 'KSampler.sampler_name', 'fixed', '']
        },
        14: {
          type: 'PrimitiveStringMultiline',
          widgets_values: ['a red fox in snow']
        },
        15: { type: 'PrimitiveNode' },
        16: { type: 'PrimitiveNode' }
      })
      expect(converted.links).toEqual(links)
      expect(await promptValues()).toEqual(before)

      await comfyPage.keyboard.undo()
      await expect
        .poll(async () => {
          const restored = await comfyPage.workflow.getExportedWorkflow()
          return restored.nodes
            .filter((node) => node.type === 'PrimitiveNode')
            .map((node) => node.id)
            .sort((a, b) => Number(a) - Number(b))
        })
        .toEqual([10, 11, 12, 13, 14, 15, 16])
    })

    test('Converts the Sampler Primitive node to a Combo that lists the sampler choices', async ({
      comfyPage
    }) => {
      const sampler = comfyPage.vueNodes.getNodeLocator('13')
      await sampler.click()
      await comfyPage.contextMenu.openFor(sampler)
      await comfyPage.contextMenu.clickMenuItemExact(convertOne)
      await expect
        .poll(async () => {
          const exported = await comfyPage.workflow.getExportedWorkflow()
          return exported.nodes.find((node) => node.id === 13)
        })
        .toMatchObject({
          type: 'PrimitiveCombo',
          widgets_values: ['euler', 'KSampler.sampler_name', 'fixed', '']
        })

      const samplerNames = await comfyPage.page.evaluate((id) => {
        const values = window
          .app!.graph.getNodeById(id)
          ?.widgets?.find((widget) => widget.name === 'sampler_name')
          ?.options.values
        if (!Array.isArray(values)) throw new Error('KSampler has no samplers')
        return values.map(String)
      }, toNodeId(2))
      const lastSampler = samplerNames.at(-1)!
      const samplerNode = comfyPage.vueNodes.getNodeByTitle('Sampler')
      await expect(
        samplerNode.getByRole('button', { name: 'KSampler · sampler_name' })
      ).toBeVisible()
      const value = new WidgetSelectDefaultFixture(samplerNode, 'value')
      await value.open()
      await expect(value.options.first()).toHaveText(samplerNames[0])
      await value.searchInput.fill(lastSampler)
      await value.options.getByText(lastSampler, { exact: true }).click()
      await expect(value.menu).toBeHidden()
      const prompt = await comfyPage.page.evaluate(async () => {
        const { output } = await window.app!.graphToPrompt()
        return {
          samplerName: output['2'].inputs.sampler_name,
          value: output['13'].inputs.value
        }
      })
      expect(prompt).toEqual({ samplerName: ['13', 0], value: lastSampler })
    })

    test('Keeps a saved sampler the backend no longer offers', async ({
      comfyPage
    }) => {
      await comfyPage.page.evaluate((id) => {
        const widget = window.app!.graph.getNodeById(id)?.widgets?.[0]
        if (!widget) throw new Error('Sampler Primitive node not found')
        widget.value = 'retired_sampler'
      }, toNodeId(13))
      const sampler = comfyPage.vueNodes.getNodeLocator('13')
      await sampler.click()
      await comfyPage.contextMenu.openFor(sampler)
      await comfyPage.contextMenu.clickMenuItemExact(convertOne)

      await expect
        .poll(async () => {
          const exported = await comfyPage.workflow.getExportedWorkflow()
          return exported.nodes.find((node) => node.id === 13)
        })
        .toMatchObject({
          type: 'PrimitiveCombo',
          widgets_values: [
            'retired_sampler',
            'KSampler.sampler_name',
            'fixed',
            ''
          ]
        })
    })

    test('Binds a new Combo by choosing a node input from search', async ({
      comfyPage
    }) => {
      const schedulers = await comfyKSamplerOptions(comfyPage, 'scheduler')
      const combo = await comfyPage.nodeOps.addNode(
        'PrimitiveCombo',
        {},
        { x: 100, y: 700 }
      )
      const node = comfyPage.vueNodes.getNodeLocator(String(combo.id))
      const value = node.getByRole('combobox', { name: 'value' })

      await test.step('A new Combo shows only the options source picker', async () => {
        await expect(value).toBeHidden()
        await node
          .getByRole('button', { name: 'Choose options source' })
          .click()
      })

      await test.step('Search offers nodes with combo inputs', async () => {
        const search = comfyPage.searchBoxV2
        await expect(search.filterChips).toContainText(['COMBO'])
        await search.input.fill('KSampler')
        await search.results
          .getByText('KSampler', { exact: true })
          .first()
          .click()
      })

      await test.step('Pick the scheduler input of KSampler', async () => {
        await comfyPage.contextMenu.litegraphContextMenu
          .getByText('scheduler', { exact: true })
          .click()
        await expect(
          node.getByRole('button', { name: 'KSampler · scheduler' })
        ).toBeVisible()
        await expect(value).toHaveText(schedulers[0])
      })

      await expect
        .poll(async () => {
          const exported = await comfyPage.workflow.getExportedWorkflow()
          return exported.nodes.find((n) => String(n.id) === String(combo.id))
            ?.widgets_values
        })
        .toEqual([schedulers[0], 'KSampler.scheduler', 'fixed', ''])
    })

    test('Binds a new Combo to the combo input it is first linked to', async ({
      comfyPage
    }) => {
      const combo = await comfyPage.nodeOps.addNode(
        'PrimitiveCombo',
        {},
        { x: 100, y: 700 }
      )
      const sampler = comfyPage.vueNodes.getNodeLocator('2')
      const node = comfyPage.vueNodes.getNodeLocator(String(combo.id))

      await test.step('Set KSampler scheduler to karras', async () => {
        await new WidgetSelectDefaultFixture(sampler, 'scheduler').selectOption(
          'karras'
        )
      })

      await test.step('Link the Combo output to the scheduler widget', async () => {
        await comfyPage.vueNodes
          .getOutputSlotConnectionDot(String(combo.id), 0)
          .dragTo(sampler.getByRole('combobox', { name: 'scheduler' }))
        await expect(
          node.getByRole('button', { name: 'KSampler · scheduler' })
        ).toBeVisible()
        await expect(node.getByRole('combobox', { name: 'value' })).toHaveText(
          'karras'
        )
      })

      const prompt = await comfyPage.page.evaluate(async (comboId) => {
        const { output } = await window.app!.graphToPrompt()
        return {
          scheduler: output['2'].inputs.scheduler,
          combo: output[String(comboId)].inputs
        }
      }, combo.id)
      expect(prompt).toEqual({
        scheduler: [String(combo.id), 0],
        combo: { value: 'karras', source: 'KSampler.scheduler' }
      })
    })

    test('Keeps the source and value of a Combo bound to a node that is not installed', async ({
      comfyPage
    }) => {
      const combo = await comfyPage.nodeOps.addNode(
        'PrimitiveCombo',
        {},
        {
          x: 100,
          y: 700
        }
      )
      const workflow = await comfyPage.workflow.getExportedWorkflow()
      const saved = workflow.nodes.find(
        (n) => String(n.id) === String(combo.id)
      )!
      saved.widgets_values = ['kept', 'MissingPack.choice', 'fixed', '']
      saved.widgets_values_named = {
        value: 'kept',
        source: 'MissingPack.choice',
        control_after_generate: 'fixed',
        control_filter_list: ''
      }
      await comfyPage.nodeOps.loadGraph(workflow)

      const node = comfyPage.vueNodes.getNodeLocator(String(combo.id))
      await expect(
        node.getByRole('button', {
          name: 'MissingPack.choice is not installed'
        })
      ).toBeVisible()
      await expect(node.getByRole('combobox', { name: 'value' })).toHaveText(
        'kept'
      )
      const exported = await comfyPage.workflow.getExportedWorkflow()
      expect(
        exported.nodes.find((n) => String(n.id) === String(combo.id))
          ?.widgets_values
      ).toEqual(['kept', 'MissingPack.choice', 'fixed', ''])
    })

    for (const title of ['Denoise', 'Random prompt']) {
      test(`Omits the Repair action for the ${title} Primitive node`, async ({
        comfyPage
      }) => {
        const { header } = await comfyPage.vueNodes.getFixtureByTitle(title)
        await comfyPage.contextMenu.openForVueNode(header)
        await expect(comfyPage.contextMenu.menuItem('Delete')).toBeVisible()
        await expect(comfyPage.contextMenu.menuItem(convertOne)).toBeHidden()
      })
    }
  }
)
