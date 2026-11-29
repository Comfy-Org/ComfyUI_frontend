import type { Page } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { openContextMenu } from '@e2e/fixtures/utils/contextMenuTestHelpers'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

const KSAMPLER = '3'
const NEGATIVE_PROMPT = '7'
function inputIndex(page: Page, nodeId: string, name: string) {
  return page.evaluate(
    ([id, inputName]) =>
      window
        .app!.graph.getNodeById(id)!
        .inputs.findIndex((input) => input.name === inputName),
    [toNodeId(nodeId), name] as const
  )
}

function inputOrigin(page: Page, nodeId: string, name: string) {
  return page.evaluate(
    ([id, inputName]) => {
      const graph = window.app!.canvas.graph ?? window.app!.graph
      const linkId = graph
        .getNodeById(id)
        ?.inputs.find((input) => input.name === inputName)?.link
      const origin =
        linkId == null ? undefined : graph.getLink(linkId)?.origin_id
      return origin == null ? null : String(origin)
    },
    [toNodeId(nodeId), name] as const
  )
}

async function compactKSampler(comfyPage: ComfyPage) {
  await openContextMenu(comfyPage, 'KSampler')
  await comfyPage.contextMenu.clickMenuItemExact('Compact Slots')
  await expect(
    comfyPage.vueNodes
      .getNodeLocator(KSAMPLER)
      .getByTestId('compact-slot-bar-input')
  ).toBeVisible()
}

test.describe('Compacted node slots', { tag: ['@vue-nodes', '@node'] }, () => {
  test.use({ initialSettings: { 'Comfy.Node.SlotCompaction': true } })

  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('default')
  })

  test('compacting hides the slot rows and keeps the node height', async ({
    comfyPage
  }) => {
    const node = comfyPage.vueNodes.getNodeLocator(KSAMPLER)
    const before = await node.boundingBox()

    await compactKSampler(comfyPage)

    const positive = await inputIndex(comfyPage.page, KSAMPLER, 'positive')
    await expect(
      comfyPage.vueNodes.getInputSlotRow(KSAMPLER, positive)
    ).toBeHidden()
    expect((await node.boundingBox())?.height).toBe(before?.height)
    await expect
      .poll(() =>
        comfyPage.page.evaluate(
          (id) => window.app!.graph.getNodeById(id)?.flags.compactSlots,
          toNodeId(KSAMPLER)
        )
      )
      .toBe(true)
  })

  test('the inspection sheet lists hidden slots and disconnects one', async ({
    comfyPage
  }) => {
    await compactKSampler(comfyPage)
    const node = comfyPage.vueNodes.getNodeLocator(KSAMPLER)

    await test.step('Open the sheet from the input bundle', async () => {
      await node.getByTestId('compact-slot-bar-input').click()
      const sheet = node.getByTestId('compact-slot-inspect-sheet')
      for (const name of ['model', 'positive', 'negative', 'latent_image'])
        await expect(sheet.getByText(name, { exact: true })).toBeVisible()
    })

    await test.step('Disconnect the negative input', async () => {
      const negative = await inputIndex(comfyPage.page, KSAMPLER, 'negative')
      await node
        .getByTestId(`compact-slot-disconnect-input-${negative}`)
        .click()
      await expect
        .poll(() => inputOrigin(comfyPage.page, KSAMPLER, 'negative'))
        .toBeNull()
    })

    await test.step('Escape closes the sheet', async () => {
      await comfyPage.page.keyboard.press('Escape')
      await expect(node.getByTestId('compact-slot-inspect-sheet')).toBeHidden()
    })
  })

  test('dropping on a palette row connects that hidden input', async ({
    comfyPage
  }) => {
    await compactKSampler(comfyPage)
    const { page } = comfyPage
    const node = comfyPage.vueNodes.getNodeLocator(KSAMPLER)
    const source = await comfyPage.vueNodes
      .getOutputSlotConnectionDot(NEGATIVE_PROMPT, 0)
      .boundingBox()
    const target = await node.boundingBox()
    if (!source || !target) throw new Error('node geometry is not available')

    await test.step('Drag a CONDITIONING link into the node', async () => {
      await page.mouse.move(
        source.x + source.width / 2,
        source.y + source.height / 2
      )
      await page.mouse.down()
      await page.mouse.move(target.x + 40, target.y + 60, { steps: 12 })
      await expect(node.getByTestId('compact-slot-drop-palette')).toBeVisible()
    })

    await test.step('Release on the positive row', async () => {
      const row = await node
        .getByTestId('compact-slot-drop-palette')
        .getByText('positive', { exact: true })
        .boundingBox()
      if (!row) throw new Error('palette row is not available')
      await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2, {
        steps: 6
      })
      await page.mouse.up()
      await expect
        .poll(() => inputOrigin(page, KSAMPLER, 'positive'))
        .toBe(NEGATIVE_PROMPT)
      await expect(node.getByTestId('compact-slot-drop-palette')).toBeHidden()
    })
  })
})
