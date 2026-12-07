import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test } from '@e2e/fixtures/linkVisibilityFixture'
import { TestIds } from '@e2e/fixtures/selectors'

const [loaderOne, loaderTwo, loaderThree] = [1, 2, 3].map(toNodeId)
const [encodeOne, encodeTwo, encodeThree, encodeFour] = [4, 5, 6, 7].map(
  toNodeId
)
const reroute = toNodeId(8)
const pastedLoader = toNodeId(9)
const clipSlot = 1

test.use({
  initialSettings: { 'Comfy.UseNewMenu': 'Disabled' }
})

for (const { renderer, tag } of [
  { renderer: 'the classic canvas', tag: ['@canvas'] },
  { renderer: 'Nodes 2.0', tag: ['@canvas', '@vue-nodes'] }
]) {
  test(
    `hides, names, connects, retargets, rebinds, moves, pastes, shows, and reloads links in ${renderer}`,
    { tag },
    async ({ comfyPage, linkVisibility }) => {
      await comfyPage.workflow.loadWorkflow('links/named_outputs')
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)

      const softExpect = expect.configure({ soft: true })
      const expectUndoSteps = (steps: number) =>
        softExpect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(steps)
      const expectClipFrom = (
        encoder: NodeId,
        loader: NodeId,
        presentation?: { hidden?: true; label?: string }
      ) =>
        expect
          .poll(() => linkVisibility.getLinkInto(encoder, 'clip'))
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation
          })
      const hidden = { hidden: true } as const
      const getter = (label: string) => ({ hidden: true as const, label })

      await test.step('Hide Link on the input slot menu hides the link', async () => {
        await linkVisibility.openSlotMenu(encodeOne, 'input', 'clip')
        await linkVisibility.chooseMenuPath('Hide Link')
        await expectClipFrom(encodeOne, loaderOne, hidden)
        await expectUndoSteps(1)
      })

      await test.step('Show Link on the badge shows it again', async () => {
        await linkVisibility.showLinksAtOutputBadge(loaderOne, clipSlot)
        await expectClipFrom(encodeOne, loaderOne)
        await expectUndoSteps(2)
      })

      await test.step('Hide Link on the noodle midpoint hides it until its badge shows it', async () => {
        await linkVisibility.hideFirstLink()
        await expectClipFrom(encodeOne, loaderOne, hidden)
        await linkVisibility.showLinksAtOutputBadge(loaderOne, clipSlot)
        await expectClipFrom(encodeOne, loaderOne)
        await expectUndoSteps(4)
      })

      await test.step('Hide Links on the output slot menu hides its links', async () => {
        await linkVisibility.openSlotMenu(loaderOne, 'output', 'CLIP')
        await linkVisibility.chooseMenuPath('Hide Links')
        await expectClipFrom(encodeOne, loaderOne, hidden)
        await expectUndoSteps(5)
      })

      await test.step('Name outputs; another type may reuse a name', async () => {
        await linkVisibility.nameOutput(loaderOne, 'CLIP', 'clip_one')
        await linkVisibility.nameOutput(loaderTwo, 'CLIP', 'clip_the_second')
        await linkVisibility.nameOutput(loaderOne, 'MODEL', 'clip_one')
        await expectClipFrom(encodeOne, loaderOne, getter('clip_one'))
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderOne))
          .toEqual({
            CLIP: [{ name: 'clip_one', label: 'clip_one' }],
            MODEL: [{ name: 'clip_one', label: 'clip_one' }]
          })
        await expectUndoSteps(8)
      })

      await test.step('Connect to Named Output offers only CLIP outputs and connects one', async () => {
        await linkVisibility.openSlotMenu(encodeTwo, 'input', 'clip')
        await comfyPage.contextMenu.menuItem('Connect to Named Output').click()
        await softExpect(linkVisibility.innermostMenuItems()).toHaveText([
          'clip_one (Load Checkpoint #1)',
          'clip_the_second (Load Checkpoint #2)'
        ])
        await linkVisibility.chooseMenuPath(
          'clip_the_second (Load Checkpoint #2)'
        )
        await expectClipFrom(encodeTwo, loaderTwo, getter('clip_the_second'))
        await expectUndoSteps(9)
      })

      await test.step('Connect to 2 Open Inputs gives every free clip input a getter in one undo step', async () => {
        await linkVisibility.openSlotMenu(loaderTwo, 'output', 'CLIP')
        await linkVisibility.chooseMenuPath('Connect to 2 Open Inputs')
        await expectClipFrom(encodeThree, loaderTwo, getter('clip_the_second'))
        await expectClipFrom(encodeFour, loaderTwo, getter('clip_the_second'))
        await expectUndoSteps(10)
        await comfyPage.keyboard.undo()
        await softExpect
          .poll(() => linkVisibility.getLinkInto(encodeThree, 'clip'))
          .toBeUndefined()
        await softExpect
          .poll(() => linkVisibility.getLinkInto(encodeFour, 'clip'))
          .toBeUndefined()
        await expectUndoSteps(9)
      })

      await test.step('Connect to Input links an output to free inputs', async () => {
        for (const [encoder, title] of [
          [encodeThree, 'CLIP Text Encode (Prompt) #6'],
          [encodeFour, 'CLIP Text Encode (Prompt) #7']
        ] as const) {
          await linkVisibility.openSlotMenu(loaderTwo, 'output', 'CLIP')
          await linkVisibility.chooseMenuPath('Connect to Input', title, 'clip')
          await expectClipFrom(encoder, loaderTwo, getter('clip_the_second'))
        }
        await expectUndoSteps(11)
      })

      await test.step('With every clip input linked, no output offers Connect to Open Inputs', async () => {
        await linkVisibility.openSlotMenu(loaderTwo, 'output', 'CLIP')
        await expect(
          comfyPage.contextMenu.menuItem('Connect to Input')
        ).toBeVisible()
        await softExpect(
          linkVisibility
            .innermostMenuItems()
            .filter({ hasText: /^Connect to \d+ Open Inputs?$/ })
        ).toHaveCount(0)
        await comfyPage.canvasOps.click({ x: 1000, y: 650 })
        await comfyPage.contextMenu.waitForHidden()
      })

      await test.step('Retarget an input to the other named output', async () => {
        await linkVisibility.openSlotMenu(encodeTwo, 'input', 'clip')
        await linkVisibility.chooseMenuPath(
          'Connect to Named Output',
          'clip_one (Load Checkpoint #1)'
        )
        await expectClipFrom(encodeTwo, loaderOne, getter('clip_one'))
        await expectUndoSteps(12)
      })

      await test.step('Naming a third loader clip_one rebinds its links and unnames the first', async () => {
        await linkVisibility.nameOutput(loaderThree, 'CLIP', 'clip_one')
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await expectClipFrom(encodeTwo, loaderThree, getter('clip_one'))
        await softExpect
          .poll(() => linkVisibility.getLinkInto(encodeThree, 'clip'))
          .toMatchObject({ originId: String(loaderTwo) })
        await softExpect
          .poll(() => linkVisibility.getLinkInto(encodeFour, 'clip'))
          .toMatchObject({ originId: String(loaderTwo) })
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderOne))
          .toEqual({ MODEL: [{ name: 'clip_one', label: 'clip_one' }] })
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderThree))
          .toEqual({ CLIP: [{ name: 'clip_one', label: 'clip_one' }] })
        await expectUndoSteps(13)
      })

      await test.step('Shift-dragging a nametag moves its links and name to another output', async () => {
        await linkVisibility.shiftDragOutputBadge(
          { nodeId: loaderTwo, slot: clipSlot },
          { nodeId: loaderOne, slot: 'CLIP' }
        )
        await expectClipFrom(encodeThree, loaderOne, getter('clip_the_second'))
        await expectClipFrom(encodeFour, loaderOne, getter('clip_the_second'))
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderOne))
          .toEqual({
            CLIP: [{ name: 'clip_the_second', label: 'clip_the_second' }],
            MODEL: [{ name: 'clip_one', label: 'clip_one' }]
          })
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderTwo))
          .toBeUndefined()
        await expectUndoSteps(14)
      })

      await test.step('Shift-dragging an output slot moves its links and name to another output', async () => {
        await linkVisibility.shiftDragOutputSlot(
          { nodeId: loaderThree, slotName: 'CLIP' },
          { nodeId: loaderTwo, slotName: 'CLIP' }
        )
        await expectClipFrom(encodeOne, loaderTwo, getter('clip_one'))
        await expectClipFrom(encodeTwo, loaderTwo, getter('clip_one'))
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderTwo))
          .toEqual({ CLIP: [{ name: 'clip_one', label: 'clip_one' }] })
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderThree))
          .toBeUndefined()
        await expectUndoSteps(15)
      })

      await test.step('Make Setter in the new source output slot menu moves the name and its links', async () => {
        await linkVisibility.openSlotMenu(loaderThree, 'output', 'CLIP')
        await linkVisibility.chooseMenuPath(
          'Make Setter',
          'clip_one (Load Checkpoint #2)'
        )
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await expectClipFrom(encodeTwo, loaderThree, getter('clip_one'))
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderThree))
          .toEqual({ CLIP: [{ name: 'clip_one', label: 'clip_one' }] })
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderTwo))
          .toBeUndefined()
        await expectUndoSteps(16)
      })

      await test.step('A second name on an output gets its own getter', async () => {
        await linkVisibility.nameOutput(loaderThree, 'CLIP', 'clip_alt')
        await linkVisibility.openSlotMenu(encodeThree, 'input', 'clip')
        await comfyPage.contextMenu.menuItem('Connect to Named Output').click()
        await softExpect(linkVisibility.innermostMenuItems()).toHaveText([
          'clip_alt (Load Checkpoint #3)',
          'clip_one (Load Checkpoint #3)',
          'clip_the_second (Load Checkpoint #1)'
        ])
        await linkVisibility.chooseMenuPath('clip_alt (Load Checkpoint #3)')
        await expectClipFrom(encodeThree, loaderThree, getter('clip_alt'))
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderThree))
          .toEqual({
            CLIP: [
              { name: 'clip_one', label: 'clip_one' },
              { name: 'clip_alt', label: 'clip_alt' }
            ]
          })
        await expectUndoSteps(18)
      })

      await test.step('Getters and Go to Setter in the slot menus frame the far end of a named link', async () => {
        await linkVisibility.keepingCamera(async () => {
          await linkVisibility.openSlotMenu(loaderThree, 'output', 'CLIP')
          await comfyPage.contextMenu.menuItem('Getters').click()
          await softExpect(linkVisibility.innermostMenuItems()).toHaveText([
            'clip_alt',
            'clip_one'
          ])
          await linkVisibility.chooseMenuPath(
            'clip_one',
            'CLIP Text Encode (Prompt) #5'
          )
          await softExpect
            .poll(() => linkVisibility.isNodeCenteredInView(encodeTwo))
            .toBe(true)
          await linkVisibility.openSlotMenu(encodeTwo, 'input', 'clip')
          await linkVisibility.chooseMenuPath('Go to Setter')
          await softExpect
            .poll(() => linkVisibility.isNodeCenteredInView(loaderThree))
            .toBe(true)
          await expectUndoSteps(18)
        })
      })

      await test.step('Shift-dragging a nametag onto a Reroute is refused, leaving its getter on its setter', async () => {
        await linkVisibility.shiftDragOutputBadge(
          { nodeId: loaderOne, slot: clipSlot },
          { nodeId: reroute, slot: 0 }
        )
        await expectClipFrom(encodeFour, loaderOne, getter('clip_the_second'))
        await softExpect
          .poll(() => linkVisibility.getOutputNames(reroute))
          .toBeUndefined()
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderOne))
          .toEqual({
            CLIP: [{ name: 'clip_the_second', label: 'clip_the_second' }],
            MODEL: [{ name: 'clip_one', label: 'clip_one' }]
          })
        await expectUndoSteps(18)
      })

      await test.step('A pasted setter keeps its labels under new identities, and the picker groups both outputs under each label', async () => {
        await linkVisibility.duplicateNode(loaderThree, [1000, 0])
        await softExpect
          .poll(() => linkVisibility.getOutputNames(pastedLoader))
          .toEqual({
            CLIP: [
              { name: 'clip_one#1', label: 'clip_one' },
              { name: 'clip_alt#1', label: 'clip_alt' }
            ]
          })
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await linkVisibility.openSlotMenu(encodeFour, 'input', 'clip')
        await comfyPage.contextMenu.menuItem('Connect to Named Output').click()
        await softExpect(linkVisibility.innermostMenuItems()).toHaveText([
          'clip_alt',
          'clip_one',
          'clip_the_second (Load Checkpoint #1)'
        ])
        await comfyPage.contextMenu.menuItem('clip_one').click()
        const holders = linkVisibility.innermostMenuItems()
        await softExpect(holders).toHaveCount(2)
        await softExpect(holders.nth(0)).toHaveAccessibleName(
          'Load Checkpoint #3'
        )
        await softExpect(holders.nth(1)).toHaveAccessibleName(
          'Load Checkpoint #9'
        )
        await linkVisibility.chooseMenuPath('Load Checkpoint #9')
        await expectClipFrom(encodeFour, pastedLoader, getter('clip_one'))
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await expectUndoSteps(20)
      })

      await test.step('Show Links on each badge shows every noodle again, keeping the names', async () => {
        await linkVisibility.showLinksAtOutputBadge(loaderThree, clipSlot)
        await linkVisibility.showLinksAtOutputBadge(loaderThree, clipSlot, 1)
        await linkVisibility.showLinksAtOutputBadge(pastedLoader, clipSlot, 1)
        await expectClipFrom(encodeOne, loaderThree, { label: 'clip_one' })
        await expectClipFrom(encodeTwo, loaderThree, { label: 'clip_one' })
        await expectClipFrom(encodeThree, loaderThree, { label: 'clip_alt' })
        await expectClipFrom(encodeFour, pastedLoader, { label: 'clip_one' })
        await expectUndoSteps(23)
      })

      await test.step('Output names and link labels survive a reload', async () => {
        await comfyPage.workflow.reloadAndWaitForApp()
        await expectClipFrom(encodeOne, loaderThree, { label: 'clip_one' })
        await expectClipFrom(encodeFour, pastedLoader, { label: 'clip_one' })
        await softExpect
          .poll(() => linkVisibility.getOutputNames(loaderOne))
          .toEqual({
            CLIP: [{ name: 'clip_the_second', label: 'clip_the_second' }],
            MODEL: [{ name: 'clip_one', label: 'clip_one' }]
          })
        await softExpect
          .poll(() => linkVisibility.getOutputNames(pastedLoader))
          .toEqual({
            CLIP: [
              { name: 'clip_one#1', label: 'clip_one' },
              { name: 'clip_alt#1', label: 'clip_alt' }
            ]
          })
      })
    }
  )

  test.describe(`Slot toolbar in ${renderer}`, { tag }, () => {
    test.use({
      initialSettings: {
        'Comfy.UseNewMenu': 'Disabled',
        'Comfy.Canvas.SelectionToolbox': true
      }
    })

    test('names an output inline, connects an empty input by name, and makes another output its setter', async ({
      comfyPage,
      linkVisibility
    }) => {
      await comfyPage.workflow.loadWorkflow('links/named_outputs')
      const toolbox = comfyPage.selectionToolbox

      await test.step('Clicking an unconnected output offers Name Output, which names it inline', async () => {
        await linkVisibility.clickSlot(loaderThree, 'output', 'CLIP')
        await toolbox.getByRole('button', { name: 'Name Output' }).click()
        const field = toolbox.getByRole('textbox', { name: 'Name Output' })
        await field.fill('clip_three')
        await field.press('Enter')
        await expect(field).toBeHidden()
        await expect
          .poll(() => linkVisibility.getOutputNames(loaderThree))
          .toEqual({ CLIP: [{ name: 'clip_three', label: 'clip_three' }] })
      })

      await test.step('Clicking an empty input connects it to a named output with a hidden link', async () => {
        await linkVisibility.clickSlot(encodeTwo, 'input', 'clip')
        await toolbox
          .getByRole('button', { name: 'Connect to Named Output' })
          .click()
        await comfyPage.page
          .getByRole('menuitem', { name: 'clip_three (Load Checkpoint #3)' })
          .click()
        await expect
          .poll(() => linkVisibility.getLinkInto(encodeTwo, 'clip'))
          .toEqual({
            originId: String(loaderThree),
            originSlot: clipSlot,
            presentation: { hidden: true, label: 'clip_three' }
          })
        await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(2)
      })

      await test.step('Make Setter on another output moves the name and its hidden link to it', async () => {
        await linkVisibility.clickSlot(loaderOne, 'output', 'CLIP')
        await toolbox.getByRole('button', { name: 'Make Setter' }).click()
        await comfyPage.page
          .getByRole('menuitem', { name: 'clip_three (Load Checkpoint #3)' })
          .click()
        await expect
          .poll(() => linkVisibility.getLinkInto(encodeTwo, 'clip'))
          .toEqual({
            originId: String(loaderOne),
            originSlot: clipSlot,
            presentation: { hidden: true, label: 'clip_three' }
          })
        await expect
          .poll(() => linkVisibility.getOutputNames(loaderOne))
          .toEqual({ CLIP: [{ name: 'clip_three', label: 'clip_three' }] })
        await expect
          .poll(() => linkVisibility.getOutputNames(loaderThree))
          .toBeUndefined()
        await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(3)
      })

      await test.step('Go to Setter and Getters in the bar go between a getter and its setter', async () => {
        await linkVisibility.clickSlot(encodeTwo, 'input', 'clip')
        await toolbox.getByRole('button', { name: 'Go to Setter' }).click()
        await expect
          .poll(() => linkVisibility.isNodeCenteredInView(loaderOne))
          .toBe(true)
        await toolbox.getByRole('button', { name: 'Getters' }).click()
        await comfyPage.page
          .getByRole('menuitem', { name: 'CLIP Text Encode (Prompt) #5' })
          .click()
        await expect
          .poll(() => linkVisibility.isNodeCenteredInView(encodeTwo))
          .toBe(true)
        await expect(
          toolbox.getByRole('button', { name: 'Go to Setter' })
        ).toBeVisible()
      })
    })
  })
}

test(
  "converts a node's outputs to named links and shows every hidden link from the canvas toolbar",
  { tag: ['@canvas', '@vue-nodes'] },
  async ({ comfyPage, linkVisibility }) => {
    await comfyPage.workflow.loadWorkflow('links/named_outputs')
    await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)

    await test.step("Convert to Named Links hides the node's links as getters of its named outputs", async () => {
      await comfyPage.contextMenu
        .openForVueNode(
          comfyPage.vueNodes
            .getNodeLocator(String(loaderOne))
            .getByTestId('node-title')
        )
        .then((menu) => menu.clickMenuItemExact('Convert to Named Links'))
      await expect
        .poll(() => linkVisibility.getLinkInto(encodeOne, 'clip'))
        .toEqual({
          originId: String(loaderOne),
          originSlot: clipSlot,
          presentation: { hidden: true, label: 'CLIP' }
        })
      await expect
        .poll(() => linkVisibility.getOutputNames(loaderOne))
        .toEqual({ CLIP: [{ name: 'CLIP', label: 'CLIP' }] })
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)
    })

    const reveal = comfyPage.page.getByTestId(
      TestIds.canvas.toggleHiddenLinksRevealButton
    )

    await test.step('Show Hidden Links on the canvas toolbar shows them without changing the workflow', async () => {
      await comfyPage.settings.setSetting('Comfy.Graph.CanvasMenu', true)
      await reveal.click()
      await expect(reveal).toHaveAttribute('aria-pressed', 'true')
      await expect(reveal).toHaveAccessibleName('Stop Showing Hidden Links')
      await expect
        .poll(() => linkVisibility.getLinkInto(encodeOne, 'clip'))
        .toMatchObject({ presentation: { hidden: true, label: 'CLIP' } })
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)
    })

    await test.step('Stop Showing Hidden Links hides them again', async () => {
      await reveal.click()
      await expect(reveal).toHaveAttribute('aria-pressed', 'false')
    })
  }
)
