import type { ComfyMouse } from '@e2e/fixtures/ComfyMouse'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { CanvasModeSelector } from '@e2e/fixtures/components/CanvasModeSelector'
import { getMiddlePoint } from '@e2e/fixtures/utils/litegraphUtils'

for (const { renderer, tag } of [
  { renderer: 'the classic canvas', tag: ['@canvas'] },
  { renderer: 'Nodes 2.0', tag: ['@canvas', '@vue-nodes'] },
]) {
  test(
    `window blur cancels a link drag in ${renderer} and allows a fresh connection`,
    { tag },
    async ({ comfyPage, comfyMouse }) => {
      await comfyPage.workflow.loadWorkflow('links/device_scale_link_drop')
      const source = await comfyPage.nodeOps.getNodeRefById(1)
      const target = await comfyPage.nodeOps.getNodeRefById(2)
      const output = await source.getOutput(0)
      const input = await target.getInputByName('destination')
      const start = await output.getPosition()
      const end = await input.getPosition()
      const isConnecting = () =>
        comfyPage.page.evaluate(
          () => window.app!.canvas.linkConnector.isConnecting,
        )

      await comfyMouse.move(start)
      await comfyMouse.drag(getMiddlePoint(start, end))
      await expect.poll(isConnecting).toBe(true)

      await comfyPage.page.evaluate(() =>
        window.dispatchEvent(new Event('blur')),
      )
      await comfyPage.nextFrame()
      await expect.poll(isConnecting).toBe(false)
      await comfyMouse.move(end)
      await comfyMouse.drop()
      await input.expectLinkCount(0)

      await comfyMouse.dragAndDrop(start, end)
      await input.expectLinkCount(1)
    },
  )
}

async function startSpacePan(comfyPage: ComfyPage, comfyMouse: ComfyMouse) {
  await comfyPage.workflow.loadWorkflow('links/device_scale_link_drop')
  const source = await comfyPage.nodeOps.getNodeRefById(1)
  const output = await source.getOutput(0)
  const start = await output.getPosition()
  const { page } = comfyPage
  const state = () =>
    page.evaluate(() => {
      const canvas = window.app!.canvas
      return {
        connecting: canvas.linkConnector.isConnecting,
        readOnly: canvas.read_only,
        panning: canvas.dragging_canvas,
      }
    })

  await comfyMouse.move(start)
  await comfyMouse.drag({ x: start.x + 60, y: start.y })
  await page.keyboard.down('Space')
  await expect
    .poll(state)
    .toEqual({ connecting: true, readOnly: true, panning: true })
  return state
}

test.describe(
  'window blur after a canvas mode choice',
  { tag: '@canvas' },
  () => {
    test.use({ initialSettings: { 'Comfy.Graph.CanvasMenu': true } })

    test('keeps Toggle Lock after Space release and blur', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const state = await startSpacePan(comfyPage, comfyMouse)
      await comfyPage.command.executeCommand('Comfy.Canvas.ToggleLock')
      await expect
        .poll(state)
        .toMatchObject({ connecting: true, readOnly: true })
      await comfyPage.page.keyboard.up('Space')
      await expect
        .poll(state)
        .toMatchObject({ connecting: true, readOnly: true })
      await comfyPage.page.evaluate(() =>
        window.dispatchEvent(new Event('blur')),
      )
      await expect
        .poll(state)
        .toEqual({ connecting: false, readOnly: true, panning: false })
      await comfyMouse.drop()
    })

    for (const [mode, readOnly] of [
      ['Hand', true],
      ['Select', false],
    ] as const) {
      test(`keeps the ${mode} choice on blur while Space is held`, async ({
        comfyPage,
        comfyMouse,
      }) => {
        const state = await startSpacePan(comfyPage, comfyMouse)
        const { page } = comfyPage
        const selector = new CanvasModeSelector(page)
        await selector.trigger.press('Enter')
        await selector.menu
          .getByRole('menuitemradio', { name: mode })
          .press('Enter')
        await expect(selector.menu).toBeHidden()
        await expect.poll(state).toMatchObject({ connecting: true, readOnly })
        await page.evaluate(() => window.dispatchEvent(new Event('blur')))
        await expect
          .poll(state)
          .toEqual({ connecting: false, readOnly, panning: false })
        await page.keyboard.up('Space')
        await comfyMouse.drop()
      })
    }
  },
)

test(
  'window blur restores editing during a Space-panned link drag before keyup',
  { tag: ['@canvas'] },
  async ({ comfyPage, comfyMouse }) => {
    const state = await startSpacePan(comfyPage, comfyMouse)
    const { page } = comfyPage
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect
      .poll(state)
      .toEqual({ connecting: false, readOnly: false, panning: false })
    await page.keyboard.up('Space')
    await comfyMouse.drop()
  },
)

test(
  'window blur cancels a subgraph input drag without removing its existing link',
  { tag: ['@canvas', '@subgraph'] },
  async ({ comfyPage, comfyMouse }) => {
    await comfyPage.workflow.loadWorkflow(
      'subgraphs/shared-definition-two-hosts-promoted-text',
    )
    const host = await comfyPage.nodeOps.getNodeRefById(11)
    await host.navigateIntoSubgraph()
    const target = await comfyPage.nodeOps.getNodeRefById(10)
    const input = await target.getInputByName('clip')
    const existingLink = await input.getLink()
    expect(existingLink).not.toBeNull()
    const start = await comfyPage.subgraph.getInputSlot('clip').getPosition()
    const isConnecting = () =>
      comfyPage.page.evaluate(
        () => window.app!.canvas.linkConnector.isConnecting,
      )

    await comfyMouse.move(start)
    await comfyMouse.drag(getMiddlePoint(start, await input.getPosition()))
    await expect.poll(isConnecting).toBe(true)

    await comfyPage.page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await comfyPage.nextFrame()
    await expect.poll(isConnecting).toBe(false)
    await comfyMouse.drop()
    await expect.poll(() => input.getLink()).toEqual(existingLink)
  },
)
