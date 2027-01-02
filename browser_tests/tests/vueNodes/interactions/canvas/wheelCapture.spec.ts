import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'Wheel over a scrollable widget',
  { tag: ['@vue-nodes', '@canvas', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('widgets/multiline_single_node', {
        nodes: { 1: { widgets_values: ['line\n'.repeat(100)] } },
      })
      await comfyPage.canvasOps.waitForViewToSettle()
    })

    for (const { mode, zooms } of [
      { mode: 'standard', zooms: false },
      { mode: 'legacy', zooms: true },
    ]) {
      test.describe(`in ${mode} navigation mode`, () => {
        test.use({ initialSettings: { 'Comfy.Canvas.NavigationMode': mode } })

        test('an unfocused textarea leaves the wheel to the canvas', async ({
          comfyPage,
          comfyMouse,
        }) => {
          const textarea = comfyPage.vueNodes
            .getNodeLocator('1')
            .getByRole('textbox', { name: 'text' })
          const scale = await comfyPage.canvasOps.getScale()
          const offset = await comfyPage.canvasOps.getOffset()

          await textarea.hover()
          await comfyMouse.wheel(0, 100)

          await expect
            .poll(() => comfyPage.canvasOps.getOffset())
            .not.toEqual(offset)
          expect((await comfyPage.canvasOps.getScale()) !== scale).toBe(zooms)
          await expect(textarea).toHaveJSProperty('scrollTop', 0)
        })

        test('an unfocused data-capture-wheel="always" element scrolls and leaves Ctrl+wheel to the canvas', async ({
          comfyPage,
          comfyMouse,
        }) => {
          const textarea = comfyPage.vueNodes
            .getNodeLocator('1')
            .getByRole('textbox', { name: 'text' })
          await textarea.evaluate((element) =>
            element.setAttribute('data-capture-wheel', 'always'),
          )
          const scale = await comfyPage.canvasOps.getScale()
          const offset = await comfyPage.canvasOps.getOffset()
          await textarea.hover()

          await test.step('Wheel scrolls the element', async () => {
            await expect(textarea).not.toBeFocused()
            await comfyMouse.wheel(0, 100)

            await expect
              .poll(() => textarea.evaluate(({ scrollTop }) => scrollTop))
              .toBeGreaterThan(0)
            expect(await comfyPage.canvasOps.getScale()).toBe(scale)
            expect(await comfyPage.canvasOps.getOffset()).toEqual(offset)
          })

          await test.step('Ctrl+wheel zooms the canvas', async () => {
            await using control = await comfyPage.keyboard.hold('Control')
            await comfyMouse.wheel(0, 100)
            await control.disposeAsync()

            await expect
              .poll(() => comfyPage.canvasOps.getScale())
              .toBeLessThan(scale)
          })
        })
      })
    }

    test.describe('with focus inside', () => {
      test.use({
        initialSettings: { 'Comfy.Canvas.NavigationMode': 'standard' },
      })

      test('a textarea scrolls and the canvas stays in standard navigation mode', async ({
        comfyPage,
        comfyMouse,
      }) => {
        const textarea = comfyPage.vueNodes
          .getNodeLocator('1')
          .getByRole('textbox', { name: 'text' })
        await textarea.click()
        await expect(textarea).toBeFocused()
        const scrollTop = await textarea.evaluate((el) => el.scrollTop)
        const scale = await comfyPage.canvasOps.getScale()
        const offset = await comfyPage.canvasOps.getOffset()

        await comfyMouse.wheel(0, 100)

        await expect
          .poll(() => textarea.evaluate((el) => el.scrollTop))
          .toBeGreaterThan(scrollTop)
        expect(await comfyPage.canvasOps.getScale()).toBe(scale)
        expect(await comfyPage.canvasOps.getOffset()).toEqual(offset)
      })
    })
  },
)
