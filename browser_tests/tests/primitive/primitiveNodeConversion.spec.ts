import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { WidgetSelectDefaultFixture } from '@e2e/fixtures/components/WidgetSelectDefault'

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
      comfyPage,
    }) => {
      const { links } = await comfyPage.workflow.getExportedWorkflow()
      const seed = comfyPage.vueNodes.getNodeLocator('10')

      await test.step('Open the node menu of the Seed Primitive', async () => {
        await seed.click()
        await comfyPage.contextMenu.openFor(seed)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      })

      await test.step('Choose Repair, Convert to Typed Core Primitive', async () => {
        await comfyPage.contextMenu.clickMenuItemExact(convertOne)
      })

      await test.step('Seed becomes a PrimitiveInt with its value, range and link', async () => {
        await expect
          .poll(async () => {
            const exported = await comfyPage.workflow.getExportedWorkflow()
            return exported.nodes.find((node) => node.id === 10)
          })
          .toMatchObject({
            type: 'PrimitiveInt',
            widgets_values: [123456, 'randomize'],
            properties: { min: 0, step: 1 },
          })
        const converted = await comfyPage.workflow.getExportedWorkflow()
        expect(converted.links).toEqual(links)
      })

      await test.step('Undo brings the Primitive back', async () => {
        await comfyPage.keyboard.undo()
        await expect
          .poll(async () => {
            const restored = await comfyPage.workflow.getExportedWorkflow()
            return restored.nodes.find((node) => node.id === 10)?.type
          })
          .toBe('PrimitiveNode')
      })
    })

    test('Converts every eligible Primitive node from the canvas menu in one undo step', async ({
      comfyPage,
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
                  resolve(value),
                ]),
              ),
            ]),
          )
        })
      const before = await promptValues()
      const { links } = await comfyPage.workflow.getExportedWorkflow()

      await test.step('Right-click the canvas', async () => {
        await comfyPage.canvasOps.rightClick(1150, 250)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      })

      await test.step('Choose Convert All Primitive Nodes', async () => {
        await comfyPage.contextMenu.clickMenuEntry(convertAll)
      })

      await test.step('Five convert, keeping values and links', async () => {
        await expect(
          comfyPage.toast.withText(
            'Converted 5 Primitive nodes to core primitives',
          ),
        ).toBeVisible()
        const converted = await comfyPage.workflow.getExportedWorkflow()
        const byId = Object.fromEntries(
          converted.nodes.map((node) => [
            node.id,
            { type: node.type, widgets_values: node.widgets_values },
          ]),
        )
        expect(byId).toMatchObject({
          10: { type: 'PrimitiveInt', widgets_values: [123456, 'randomize'] },
          11: { type: 'PrimitiveInt', widgets_values: [20, 'fixed'] },
          12: { type: 'PrimitiveFloat', widgets_values: [7.5] },
          13: {
            type: 'PrimitiveCombo',
            widgets_values: ['euler', 'KSampler.sampler_name', 'fixed', ''],
          },
          14: {
            type: 'PrimitiveStringMultiline',
            widgets_values: ['a red fox in snow'],
          },
          15: { type: 'PrimitiveNode' },
          16: { type: 'PrimitiveNode' },
        })
        expect(converted.links).toEqual(links)
        expect(await promptValues()).toEqual(before)
      })

      await test.step('One Undo restores all seven Primitives', async () => {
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
    })

    test('Keeps the downstream range, so an out-of-range edit clamps', async ({
      comfyPage,
    }) => {
      const steps = comfyPage.vueNodes.getNodeLocator('11')
      const value = steps.getByRole('spinbutton', {
        name: 'value',
        exact: true,
      })

      await test.step('Convert the Steps Primitive from its menu', async () => {
        await steps.click()
        await comfyPage.contextMenu.openFor(steps)
        await comfyPage.contextMenu.clickMenuItemExact(convertOne)
        await expect(value).toHaveValue('20')
      })

      await test.step('Typing 20000 clamps to KSampler steps max 10000', async () => {
        await value.fill('20000')
        await value.press('Enter')
        await expect(value).toHaveValue('10000')
        await expect
          .poll(() =>
            comfyPage.page.evaluate(async () => {
              const { output } = await window.app!.graphToPrompt()
              return output['11'].inputs.value
            }),
          )
          .toBe(10000)
      })
    })

    for (const title of ['Denoise', 'Random prompt']) {
      test(`Omits the Repair action for the ${title} Primitive node`, async ({
        comfyPage,
      }) => {
        await test.step(`Open the node menu of the ${title} Primitive`, async () => {
          const { header } = await comfyPage.vueNodes.getFixtureByTitle(
            new RegExp(`^${title}$`),
          )
          await comfyPage.contextMenu.openForVueNode(header)
          await expect(comfyPage.contextMenu.menuItem('Delete')).toBeVisible()
        })

        await test.step('The menu offers no Convert item', async () => {
          await expect(comfyPage.contextMenu.menuItem(convertOne)).toBeHidden()
        })
      })
    }
  },
)

test.describe(
  'Legacy Combo Primitive conversion',
  { tag: ['@vue-nodes', '@node', '@oss'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('primitive/legacy_primitive_combo')
    })

    test('Converts the Sampler Primitive into a Combo primitive that drives both samplers', async ({
      comfyPage,
    }) => {
      const queuedSamplers = () =>
        comfyPage.page.evaluate(async () => {
          const { output } = await window.app!.graphToPrompt()
          return [
            output['2'].inputs.sampler_name,
            output['3'].inputs.sampler_name,
          ]
        })
      const nodeTypes = async () => {
        const { nodes } = await comfyPage.workflow.getExportedWorkflow()
        return Object.fromEntries(nodes.map((node) => [node.id, node.type]))
      }
      const { links } = await comfyPage.workflow.getExportedWorkflow()
      const combo = comfyPage.vueNodes.getNodeLocator('10')
      const samplerName = new WidgetSelectDefaultFixture(combo, 'sampler_name')

      await test.step('Right-click the canvas and choose Convert All Primitive Nodes', async () => {
        await comfyPage.canvasOps.rightClick(1150, 300)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
        await comfyPage.contextMenu.clickMenuEntry(convertAll)
      })

      await test.step('The Sampler converts; the filtered Scheduler stays legacy', async () => {
        await expect(
          comfyPage.toast.withText(
            'Converted 1 Primitive node to a core primitive',
          ),
        ).toContainText('filters its combo control')
        await expect.poll(nodeTypes).toMatchObject({
          10: 'PrimitiveCombo',
          11: 'PrimitiveNode',
        })
        const converted = await comfyPage.workflow.getExportedWorkflow()
        expect(converted.links).toEqual(links)
        expect(converted.nodes.find((node) => node.id === 10)).toMatchObject({
          widgets_values: ['heun', 'KSampler.sampler_name', 'randomize', ''],
        })
      })

      await test.step('One Undo restores the legacy Primitive, and Redo converts it again', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(nodeTypes).toMatchObject({
          10: 'PrimitiveNode',
          11: 'PrimitiveNode',
        })
        const restored = await comfyPage.workflow.getExportedWorkflow()
        expect(restored.links).toEqual(links)
        await comfyPage.keyboard.redo()
        await expect.poll(nodeTypes).toMatchObject({ 10: 'PrimitiveCombo' })
      })

      await test.step('The Combo keeps heun under the sampler_name label', async () => {
        await expect(samplerName.trigger).toHaveText('heun')
        await expect(
          new WidgetSelectDefaultFixture(combo, 'source').trigger,
        ).toBeHidden()
      })

      await test.step('Pick dpmpp_2m; both samplers queue it', async () => {
        await samplerName.selectOption('dpmpp_2m')
        await expect.poll(queuedSamplers).toEqual(['dpmpp_2m', 'dpmpp_2m'])
      })
    })
  },
)
