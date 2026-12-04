import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test } from '@e2e/fixtures/linkVisibilityFixture'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

const firstLoader = toNodeId(4)
const secondLoader = toNodeId(10)
const linkedEncoder = toNodeId(6)
const freeEncoder = toNodeId(7)
const clipSlot = 1

test.use({
  initialSettings: { 'Comfy.UseNewMenu': 'Disabled' }
})

test.beforeEach(async ({ comfyPage }) => {
  await comfyPage.workflow.loadWorkflow('links/named_outputs')
  await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)
})

test(
  'hides, names, retargets, and shows links from the canvas menus',
  { tag: '@canvas' },
  async ({ comfyPage, linkVisibility }) => {
    const menuItem = (name: string) =>
      comfyPage.page.getByRole('menuitem', { name, exact: true })
    const submenu = (name: string) => menuItem(`${name} >`)
    const expectLinkInto = (
      nodeId: typeof linkedEncoder,
      expected: Awaited<ReturnType<typeof linkVisibility.getLinkInto>>
    ) =>
      expect
        .poll(() => linkVisibility.getLinkInto(nodeId, 'clip'))
        .toEqual(expected)
    const softExpect = expect.configure({ soft: true })
    const expectUndoSteps = (steps: number) =>
      softExpect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(steps)
    const original = { originId: String(firstLoader), originSlot: clipSlot }

    await test.step('Hide Link on the input slot hides its link', async () => {
      await linkVisibility.openLitegraphSlotMenu(linkedEncoder, 'input', 'clip')
      await comfyPage.contextMenu.clickLitegraphMenuItem('Hide Link')
      await expectLinkInto(linkedEncoder, {
        ...original,
        presentation: { hidden: true }
      })
      await expectUndoSteps(1)
    })

    await test.step('Show Link on the badge restores it', async () => {
      await linkVisibility.showLinksAtOutputBadge(firstLoader, clipSlot)
      await expectLinkInto(linkedEncoder, {
        ...original,
        presentation: undefined
      })
      await expectUndoSteps(2)
    })

    await test.step('Hide Link on the noodle midpoint hides it until its badge shows it', async () => {
      await linkVisibility.hideFirstLink()
      await expectLinkInto(linkedEncoder, {
        ...original,
        presentation: { hidden: true }
      })
      await linkVisibility.showLinksAtOutputBadge(firstLoader, clipSlot)
      await expectUndoSteps(4)
    })

    await test.step('Hide Links on the output slot hides its links', async () => {
      await linkVisibility.openLitegraphSlotMenu(firstLoader, 'output', 'CLIP')
      await comfyPage.contextMenu.clickLitegraphMenuItem('Hide Links')
      await expectLinkInto(linkedEncoder, {
        ...original,
        presentation: { hidden: true }
      })
      await expectUndoSteps(5)
    })

    await test.step('Name outputs, deduplicating same-type names', async () => {
      for (const [nodeId, slot] of [
        [firstLoader, 'CLIP'],
        [secondLoader, 'CLIP'],
        [firstLoader, 'MODEL']
      ] as const) {
        await linkVisibility.openLitegraphSlotMenu(nodeId, 'output', slot)
        await comfyPage.contextMenu.clickLitegraphMenuItem('Name Output')
        await linkVisibility.promptInput.fill('text')
        await linkVisibility.promptInput.press('Enter')
        await expect(linkVisibility.promptInput).toBeHidden()
      }
      await softExpect
        .poll(() => linkVisibility.getOutputNames(firstLoader))
        .toEqual({
          CLIP: { name: 'text', label: 'text' },
          MODEL: { name: 'text', label: 'text' }
        })
      await softExpect
        .poll(() => linkVisibility.getOutputNames(secondLoader))
        .toEqual({ CLIP: { name: 'text#1', label: 'text' } })
      await expectUndoSteps(8)
    })

    await test.step('Retarget the input to the other named output', async () => {
      await linkVisibility.openLitegraphSlotMenu(linkedEncoder, 'input', 'clip')
      await submenu('Connect to Named Output').click()
      await submenu('text').click()
      await softExpect(
        comfyPage.contextMenu.litegraphContextMenu.last().getByRole('menuitem')
      ).toHaveText(['Load Checkpoint #10', 'Load Checkpoint #4'])
      await menuItem('Load Checkpoint #10').click()
      await comfyPage.contextMenu.waitForHidden()
      await expectLinkInto(linkedEncoder, {
        originId: String(secondLoader),
        originSlot: clipSlot,
        presentation: { hidden: true }
      })
      await expectUndoSteps(9)
    })

    await test.step('Connect a named output to a free input', async () => {
      await linkVisibility.openLitegraphSlotMenu(firstLoader, 'output', 'CLIP')
      await submenu('Connect to Input').click()
      await submenu('CLIP Text Encode (Prompt) #7').click()
      await menuItem('clip').click()
      await comfyPage.contextMenu.waitForHidden()
      await expectLinkInto(freeEncoder, {
        ...original,
        presentation: { hidden: true }
      })
      await expectUndoSteps(10)
    })

    await test.step('Show Link on each badge shows the noodles again', async () => {
      await linkVisibility.showLinksAtOutputBadge(firstLoader, clipSlot)
      await linkVisibility.showLinksAtOutputBadge(secondLoader, clipSlot)
      await expect
        .poll(
          async () =>
            (await comfyPage.workflow.getExportedWorkflow()).extra
              ?.linkPresentation ?? {}
        )
        .toEqual({})
      await expectUndoSteps(12)
    })
  }
)

test(
  'names an output and connects it to an input from the Vue slot menu',
  { tag: ['@canvas', '@vue-nodes'] },
  async ({ comfyPage, linkVisibility }) => {
    const softExpect = expect.configure({ soft: true })
    const menuItem = (name: string) =>
      comfyPage.page.getByRole('menuitem', { name, exact: true })
    const clipOutput = new VueNodeFixture(
      comfyPage.vueNodes.getNodeLocator(String(secondLoader))
    ).getSlot('CLIP')

    await test.step('Name the output', async () => {
      await clipOutput.click({ button: 'right' })
      await comfyPage.contextMenu.clickMenuItemExact('Name Output')
      const dialog = comfyPage.page.getByRole('dialog')
      await dialog.getByRole('textbox').fill('text')
      await dialog.getByRole('textbox').press('Enter')
      await expect(dialog).toBeHidden()
    })

    await softExpect
      .poll(() => linkVisibility.getOutputNames(secondLoader))
      .toEqual({ CLIP: { name: 'text', label: 'text' } })
    await softExpect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)

    await test.step('Connect to a free input', async () => {
      await clipOutput.click({ button: 'right' })
      await menuItem('Connect to Input').click()
      await menuItem('CLIP Text Encode (Prompt) #7').click()
      await comfyPage.contextMenu.clickMenuItemExact('clip')
    })

    await expect
      .poll(() => linkVisibility.getLinkInto(freeEncoder, 'clip'))
      .toEqual({
        originId: String(secondLoader),
        originSlot: clipSlot,
        presentation: { hidden: true }
      })
    await softExpect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(2)
  }
)
