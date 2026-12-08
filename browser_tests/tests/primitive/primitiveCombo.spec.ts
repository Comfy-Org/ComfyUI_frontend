import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { WidgetSelectDefaultFixture } from '@e2e/fixtures/components/WidgetSelectDefault'
import { primitiveComboFixture as test } from '@e2e/fixtures/primitiveComboFixture'

test.describe(
  'Combo primitive',
  { tag: ['@vue-nodes', '@node', '@widget'] },
  () => {
    test('Binds from its source select, searched by display or internal name', async ({
      comfyPage
    }) => {
      const combo = await comfyPage.nodeOps.addNode(
        'PrimitiveCombo',
        {},
        { x: 40, y: 120 }
      )
      const node = comfyPage.vueNodes.getNodeLocator(String(combo.id))
      const value = node.getByRole('combobox', { name: 'value' })
      const source = new WidgetSelectDefaultFixture(node, 'source')

      await test.step('A new Combo shows only the source select', async () => {
        await expect(value).toBeHidden()
        await expect(source.trigger).toHaveText('Choose options source')
      })

      await test.step('Sources are grouped in pack folders', async () => {
        await source.open()
        await expect(
          source.options.getByText('Comfy Core', { exact: true })
        ).toBeVisible()
      })

      await test.step('Search matches the display name', async () => {
        await source.searchInput.fill('Upscale Image upscale')
        await expect(
          source.options.getByText('Upscale Image · upscale_method', {
            exact: true
          })
        ).toBeVisible()
      })

      await test.step('Search matches the internal node name', async () => {
        await source.searchInput.fill('ImageScale.upscale')
        await source.options
          .getByText('Upscale Image · upscale_method', { exact: true })
          .click()
        await expect(source.menu).toBeHidden()
      })

      await test.step('The Combo lists the bound input options under its name', async () => {
        await expect(source.trigger).toHaveText(
          'Upscale Image · upscale_method'
        )
        await expect(
          node.getByRole('combobox', { name: 'upscale_method' })
        ).toHaveText('nearest-exact')
      })

      await expect
        .poll(async () => {
          const exported = await comfyPage.workflow.getExportedWorkflow()
          return exported.nodes.find((n) => String(n.id) === String(combo.id))
            ?.widgets_values
        })
        .toEqual(['nearest-exact', 'ImageScale.upscale_method', 'fixed', ''])
    })

    test('Binds to the combo input it is first linked to', async ({
      comfyPage
    }) => {
      const combo = await comfyPage.nodeOps.addNode(
        'PrimitiveCombo',
        {},
        { x: 40, y: 120 }
      )
      const sampler = comfyPage.vueNodes.getNodeLocator('3')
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
          node.getByRole('combobox', { name: 'scheduler' })
        ).toHaveText('karras')
        await expect(
          new WidgetSelectDefaultFixture(node, 'source').trigger
        ).toBeHidden()
      })

      await expect
        .poll(() =>
          comfyPage.page.evaluate(async (comboId) => {
            const { output } = await window.app!.graphToPrompt()
            return {
              scheduler: output['3'].inputs.scheduler,
              combo: output[String(comboId)].inputs
            }
          }, combo.id)
        )
        .toEqual({
          scheduler: [String(combo.id), 0],
          combo: { value: 'karras', source: 'KSampler.scheduler' }
        })
    })

    test('Dims the combo inputs a bound Combo cannot drive while its link is dragged', async ({
      comfyPage,
      comfyMouse
    }) => {
      const combo = await comfyPage.nodeOps.addNode(
        'PrimitiveCombo',
        {},
        { x: 40, y: 120 }
      )
      const node = comfyPage.vueNodes.getNodeLocator(String(combo.id))
      const sampler = comfyPage.vueNodes.getNodeLocator('3')
      const samplerName = sampler.getByRole('combobox', {
        name: 'sampler_name'
      })
      const scheduler = sampler.getByRole('combobox', { name: 'scheduler' })
      const samplerNameSlot = comfyPage.vueNodes.getWidgetInputSlot(
        sampler,
        'sampler_name'
      )
      const schedulerSlot = comfyPage.vueNodes.getWidgetInputSlot(
        sampler,
        'scheduler'
      )

      await test.step('Bind the Combo to KSampler sampler_name', async () => {
        await new WidgetSelectDefaultFixture(node, 'source').selectOption(
          'KSampler · sampler_name'
        )
        await expect(
          node.getByRole('combobox', { name: 'sampler_name' })
        ).toHaveText('euler')
      })

      const output = await comfyPage.vueNodes
        .getOutputSlotConnectionDot(String(combo.id), 0)
        .boundingBox()
      await comfyMouse.move({
        x: output!.x + output!.width / 2,
        y: output!.y + output!.height / 2
      })
      await comfyMouse.down()

      await test.step('The scheduler socket is dimmed', async () => {
        await scheduler.hover()
        await expect(schedulerSlot).toHaveCSS('opacity', '0.4')
      })

      await test.step('The sampler_name socket is not dimmed', async () => {
        await samplerName.hover()
        await expect(samplerNameSlot).toHaveCSS('opacity', '1')
      })

      await test.step('Dropping on scheduler links sampler_name instead', async () => {
        await scheduler.hover()
        await comfyMouse.drop()
        await expect
          .poll(() =>
            comfyPage.page.evaluate(async () => {
              const { output } = await window.app!.graphToPrompt()
              const { sampler_name, scheduler } = output['3'].inputs
              return { sampler_name, scheduler }
            })
          )
          .toEqual({ sampler_name: [String(combo.id), 0], scheduler: 'normal' })
      })
    })

    test('Keeps the source and value of a Combo bound to a node that is not installed', async ({
      comfyPage
    }) => {
      const combo = await comfyPage.nodeOps.addNode(
        'PrimitiveCombo',
        {},
        { x: 40, y: 120 }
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
      const source = new WidgetSelectDefaultFixture(node, 'source').trigger
      await expect(source).toHaveText('MissingPack.choice')
      await expect(source).toHaveAttribute('aria-invalid', 'true')
      await expect(node.getByRole('combobox', { name: 'choice' })).toHaveText(
        'kept'
      )
      const exported = await comfyPage.workflow.getExportedWorkflow()
      expect(
        exported.nodes.find((n) => String(n.id) === String(combo.id))
          ?.widgets_values
      ).toEqual(['kept', 'MissingPack.choice', 'fixed', ''])
    })
  }
)
