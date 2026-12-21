import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import {
  DEEP_LORA,
  FIRST_LORA,
  LONG_LORA,
  LORA_COUNT,
  LORA_NAMES,
  SEARCH_HITS,
  largeLoraComboTest as test,
  loraCombo,
} from '@e2e/fixtures/largeLoraComboFixture'
import { holdAnimationFrames } from '@e2e/fixtures/utils/timing'

test.describe(
  'Vue combo widget with 10k options',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('vueNodes/large-lora-stack')
    })

    test('renders only a window of the options, also while searching', async ({
      comfyPage,
    }) => {
      const combo = loraCombo(comfyPage, 'LoRA deep')
      await combo.open()
      await expect
        .poll(async () =>
          Number(await combo.options.first().getAttribute('aria-setsize')),
        )
        .toBeGreaterThan(700)
      await expect.poll(() => combo.options.count()).toBeLessThan(100)
      await combo.searchInput.fill('.safetensors')

      await expect(combo.options.first()).toHaveAttribute(
        'aria-setsize',
        String(LORA_COUNT),
      )
      await expect.poll(() => combo.options.count()).toBeLessThan(100)

      await combo.searchInput.fill('sdxl/')
      await expect(combo.options.first()).toHaveAttribute(
        'aria-setsize',
        String(LORA_NAMES.filter((name) => name.includes('sdxl/')).length),
      )
      await expect.poll(() => combo.options.count()).toBeLessThan(100)
    })

    test('opening reveals and highlights a selected value deep in the list', async ({
      comfyPage,
    }) => {
      const combo = loraCombo(comfyPage, 'LoRA deep')
      await combo.open()

      const selected = combo.menu.getByRole('option', {
        name: 'zz_deep_target_v1.safetensors',
        exact: true,
        selected: true,
      })
      await expect(selected).toBeInViewport()
      await expect(selected).toHaveAttribute('data-highlighted')
    })

    test('selecting a far value by search records history and is revealed on reopen', async ({
      comfyPage,
    }) => {
      const target = SEARCH_HITS[2]
      const combo = loraCombo(comfyPage, 'LoRA first')
      const widget = await (
        await comfyPage.nodeOps.getNodeRefById(2)
      ).getWidgetByName('lora_name')

      await test.step('search narrows 10k names to the matches', async () => {
        await combo.open()
        await combo.searchInput.fill('miku')
        await expect(combo.options).toHaveText(SEARCH_HITS)
      })

      await test.step('clicking a match selects it', async () => {
        await combo.options.getByText(target, { exact: true }).click()
        await expect(combo.menu).toBeHidden()
        await expect(combo.trigger).toHaveText('hatsune_miku_v3')
        await expect.poll(() => widget.getValue()).toBe(target)
      })

      await test.step('reopening reveals the selection', async () => {
        await combo.open()
        await expect(
          combo.menu.getByRole('option', {
            name: 'hatsune_miku_v3.safetensors',
            selected: true,
          }),
        ).toBeInViewport()
        await combo.searchInput.press('Escape')
        await expect(combo.menu).toBeHidden()
      })

      await test.step('undo restores the previous value', async () => {
        await comfyPage.page.keyboard.press('ControlOrMeta+z')
        await expect.poll(() => widget.getValue()).toBe(FIRST_LORA)
      })
    })

    test('keyboard navigation reaches and wraps between both ends of the list', async ({
      comfyPage,
    }) => {
      const combo = loraCombo(comfyPage, 'LoRA first')
      const widget = await (
        await comfyPage.nodeOps.getNodeRefById(2)
      ).getWidgetByName('lora_name')
      const option = (name: string) =>
        combo.menu.getByRole('option', { name, exact: true })
      await combo.open()
      await combo.searchInput.fill('.safetensors')

      await test.step('End highlights the last option', async () => {
        await comfyPage.page.keyboard.press('End')
        await expect(option(LORA_NAMES[LORA_COUNT - 1])).toHaveAttribute(
          'data-highlighted',
        )
      })

      await test.step('ArrowDown on the last option wraps to the first', async () => {
        await comfyPage.page.keyboard.press('ArrowDown')
        await expect(option(LORA_NAMES[0])).toHaveAttribute('data-highlighted')
      })

      await test.step('ArrowUp on the first option wraps to the last', async () => {
        await comfyPage.page.keyboard.press('ArrowUp')
        await expect(option(LORA_NAMES[LORA_COUNT - 1])).toHaveAttribute(
          'data-highlighted',
        )
      })

      await test.step('Home and ArrowDown highlight the second option', async () => {
        await comfyPage.page.keyboard.press('Home')
        await expect(option(LORA_NAMES[0])).toHaveAttribute('data-highlighted')
        await comfyPage.page.keyboard.press('ArrowDown')
        await expect(option(LORA_NAMES[1])).toHaveAttribute('data-highlighted')
      })

      await test.step('Enter selects the highlighted option', async () => {
        await comfyPage.page.keyboard.press('Enter')
        await expect.poll(() => widget.getValue()).toBe(LORA_NAMES[1])
      })
    })

    for (const { title, nodeId } of [
      { title: 'LoRA first', nodeId: 2 },
      { title: 'LoRA deep', nodeId: 1 },
    ]) {
      test(`arrow keys typed before a late frame still move the search highlight (${title})`, async ({
        comfyPage,
      }) => {
        const combo = loraCombo(comfyPage, title)
        const widget = await (
          await comfyPage.nodeOps.getNodeRefById(nodeId)
        ).getWidgetByName('lora_name')
        await combo.open()

        const releaseFrames = await holdAnimationFrames(comfyPage.page)
        await combo.searchInput.pressSequentially('miku')
        await expect(combo.options).toHaveText(SEARCH_HITS)
        await comfyPage.page.keyboard.press('ArrowDown')
        await comfyPage.page.keyboard.press('ArrowDown')
        await releaseFrames()
        await expect(
          combo.menu.getByRole('option', { name: SEARCH_HITS[2], exact: true }),
        ).toHaveAttribute('data-highlighted')

        await comfyPage.page.keyboard.press('Enter')
        await expect.poll(() => widget.getValue()).toBe(SEARCH_HITS[2])
      })
    }

    test('arrow keys typed before a late frame move from the revealed selection', async ({
      comfyPage,
    }) => {
      const combo = loraCombo(comfyPage, 'LoRA deep')
      const widget = await (
        await comfyPage.nodeOps.getNodeRefById(1)
      ).getWidgetByName('lora_name')

      const releaseFrames = await holdAnimationFrames(comfyPage.page)
      await combo.open()
      await comfyPage.page.keyboard.press('ArrowUp')
      const previousLora = LORA_NAMES[LORA_NAMES.indexOf(DEEP_LORA) - 1]
      await releaseFrames()
      await expect(
        combo.menu.getByRole('option', {
          name: previousLora.slice(previousLora.lastIndexOf('/') + 1),
          exact: true,
        }),
      ).toHaveAttribute('data-highlighted')

      await comfyPage.page.keyboard.press('Enter')
      await expect.poll(() => widget.getValue()).toBe(previousLora)
    })

    test('a very long name keeps the popup inside the viewport', async ({
      comfyPage,
    }) => {
      const combo = loraCombo(comfyPage, 'LoRA first')
      await combo.open()
      await combo.searchInput.fill('extremely_long')

      await expect(combo.options).toHaveText([LONG_LORA])
      await expect(combo.menu).toBeInViewport({ ratio: 1 })
    })
  },
)
