import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test } from '@e2e/fixtures/linkVisibilityFixture'
import { TestIds } from '@e2e/fixtures/selectors'

const [loaderOne, loaderTwo, loaderThree] = [1, 2, 3].map(toNodeId)
const [encodeOne, encodeTwo, encodeThree, encodeFour] = [4, 5, 6, 7].map(
  toNodeId,
)
const reroute = toNodeId(8)
const pastedLoader = toNodeId(9)
const clipSlot = 1

test.use({
  initialSettings: {
    'Comfy.UseNewMenu': 'Disabled',
    'Comfy.Canvas.SelectionToolbox': true,
  },
})

test(
  'names subgraph inputs independently and connects a subgraph output by name',
  { tag: ['@canvas', '@subgraph', '@vue-nodes'] },
  async ({ comfyPage, linkVisibility, namedOutputs }) => {
    await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
    await comfyPage.vueNodes.enterSubgraph('2')

    await test.step('Give the input two names through its port menu', async () => {
      for (const label of ['conditioning', 'spare']) {
        await comfyPage.subgraph.rightClickInputSlot('positive')
        await namedOutputs.chooseMenuPath('Name Output')
        await linkVisibility.nameField.fill(label)
        await linkVisibility.nameField.press('Enter')
        await expect(linkVisibility.nameField).toBeHidden()
      }
    })

    await test.step('Connect the output to a named node output', async () => {
      await namedOutputs.nameOutput(toNodeId(1), 'LATENT', 'latent')
      await comfyPage.subgraph.rightClickOutputSlot('LATENT')
      await comfyPage.contextMenu.menuItem('Connect to Named Output').click()
      await comfyPage.contextMenu
        .menuItem('latent (KSampler #1)')
        .press('Enter')
      await comfyPage.contextMenu.waitForHidden()
      await expect
        .poll(() =>
          comfyPage.page.evaluate(() => {
            const graph = window.app!.canvas.subgraph!
            return graph.asSerialisable().links
          }),
        )
        .toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              hidden: true,
              label: 'latent',
              origin_id: 1,
              target_id: -20,
            }),
          ]),
        )
    })

    await test.step('Remove one input name without losing the other', async () => {
      await comfyPage.subgraph.rightClickInputSlot('positive')
      await namedOutputs.chooseMenuPath('Remove Name', 'spare')
      const positiveId = await comfyPage.page.evaluate(
        () =>
          window.app!.canvas.subgraph!.inputs.find(
            ({ name }) => name === 'positive',
          )?.id,
      )
      await expect
        .poll(() =>
          comfyPage.page.evaluate(
            () =>
              window.app!.canvas.subgraph!.asSerialisable().extra.outputNames,
          ),
        )
        .toEqual({
          [`${positiveId}`]: [{ name: 'conditioning', label: 'conditioning' }],
        })
    })
  },
)

for (const { renderer, tag } of [
  { renderer: 'the classic canvas', tag: ['@canvas'] },
  { renderer: 'Nodes 2.0', tag: ['@canvas', '@vue-nodes'] },
]) {
  test(
    `hides, names, connects, retargets, rebinds, moves, pastes, shows, and reloads links in ${renderer}`,
    { tag },
    async ({ comfyPage, linkVisibility, namedOutputs }) => {
      await comfyPage.workflow.loadWorkflow('links/named_outputs')
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)

      const softExpect = expect.configure({ soft: true })
      const expectUndoSteps = (steps: number) =>
        softExpect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(steps)
      const expectClipFrom = (
        encoder: NodeId,
        loader: NodeId,
        presentation?: { hidden?: true; label?: string },
      ) =>
        expect
          .poll(() => namedOutputs.getLinkInto(encoder, 'clip'))
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation,
          })
      const hidden = { hidden: true } as const
      const getter = (label: string) => ({ hidden: true as const, label })

      await test.step('Hide Link on the input slot menu hides the link', async () => {
        await namedOutputs.openSlotMenu(encodeOne, 'input', 'clip')
        await namedOutputs.chooseMenuPath('Hide Link')
        await expectClipFrom(encodeOne, loaderOne, hidden)
        await expectUndoSteps(1)
      })

      await test.step('Show Links shows it again', async () => {
        await namedOutputs.showOutputLinks(loaderOne, 'CLIP')
        await expectClipFrom(encodeOne, loaderOne)
        await expectUndoSteps(2)
      })

      await test.step('Hide Link on the noodle midpoint hides it until Show Links shows it', async () => {
        await linkVisibility.hideFirstLink()
        await expectClipFrom(encodeOne, loaderOne, hidden)
        await namedOutputs.showOutputLinks(loaderOne, 'CLIP')
        await expectClipFrom(encodeOne, loaderOne)
        await expectUndoSteps(4)
      })

      await test.step('Hide Links on the output slot menu hides its links', async () => {
        await namedOutputs.openSlotMenu(loaderOne, 'output', 'CLIP')
        await namedOutputs.chooseMenuPath('Hide Links')
        await expectClipFrom(encodeOne, loaderOne, hidden)
        await expectUndoSteps(5)
      })

      await test.step('Name outputs; a name another output holds gets the next #n suffix', async () => {
        await namedOutputs.nameOutput(loaderOne, 'CLIP', 'clip_one')
        await namedOutputs.nameOutput(loaderTwo, 'CLIP', 'clip_the_second')
        await namedOutputs.nameOutput(loaderOne, 'MODEL', 'clip_one')
        await expectClipFrom(encodeOne, loaderOne, getter('clip_one'))
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderOne))
          .toEqual({
            CLIP: [{ name: 'clip_one', label: 'clip_one' }],
            MODEL: [{ name: 'clip_one#1', label: 'clip_one#1' }],
          })
        await expectUndoSteps(8)
      })

      await test.step('Connect to Named Output offers only CLIP outputs and connects one', async () => {
        await namedOutputs.openSlotMenu(encodeTwo, 'input', 'clip')
        await comfyPage.contextMenu.menuItem('Connect to Named Output').click()
        await softExpect(namedOutputs.innermostMenuItems()).toHaveText([
          'clip_one (Load Checkpoint #1)',
          'clip_the_second (Load Checkpoint #2)',
        ])
        await namedOutputs.chooseMenuPath(
          'clip_the_second (Load Checkpoint #2)',
        )
        await expectClipFrom(encodeTwo, loaderTwo, getter('clip_the_second'))
        await expectUndoSteps(9)
      })

      await test.step('Connect to 2 Open Inputs gives every free clip input a getter in one undo step', async () => {
        await namedOutputs.openSlotMenu(loaderTwo, 'output', 'CLIP')
        await namedOutputs.chooseMenuPath('Connect to 2 Open Inputs')
        await expectClipFrom(encodeThree, loaderTwo, getter('clip_the_second'))
        await expectClipFrom(encodeFour, loaderTwo, getter('clip_the_second'))
        await expectUndoSteps(10)
        await comfyPage.keyboard.undo()
        await softExpect
          .poll(() => namedOutputs.getLinkInto(encodeThree, 'clip'))
          .toBeUndefined()
        await softExpect
          .poll(() => namedOutputs.getLinkInto(encodeFour, 'clip'))
          .toBeUndefined()
        await expectUndoSteps(9)
      })

      await test.step('Connect to Input links an output to free inputs', async () => {
        for (const [encoder, title] of [
          [encodeThree, 'CLIP Text Encode (Prompt) #6'],
          [encodeFour, 'CLIP Text Encode (Prompt) #7'],
        ] as const) {
          await namedOutputs.openSlotMenu(loaderTwo, 'output', 'CLIP')
          await namedOutputs.chooseMenuPath('Connect to Input', title, 'clip')
          await expectClipFrom(encoder, loaderTwo, getter('clip_the_second'))
        }
        await expectUndoSteps(11)
      })

      await test.step('With every clip input linked, no output offers Connect to Open Inputs', async () => {
        await namedOutputs.openSlotMenu(loaderTwo, 'output', 'CLIP')
        await expect(
          comfyPage.contextMenu.menuItem('Connect to Input'),
        ).toBeVisible()
        await softExpect(
          namedOutputs
            .innermostMenuItems()
            .filter({ hasText: /^Connect to \d+ Open Inputs?$/ }),
        ).toHaveCount(0)
        await comfyPage.canvasOps.click({ x: 1000, y: 650 })
        await comfyPage.contextMenu.waitForHidden()
      })

      await test.step('Retarget an input to the other named output', async () => {
        await namedOutputs.openSlotMenu(encodeTwo, 'input', 'clip')
        await namedOutputs.chooseMenuPath(
          'Connect to Named Output',
          'clip_one (Load Checkpoint #1)',
        )
        await expectClipFrom(encodeTwo, loaderOne, getter('clip_one'))
        await expectUndoSteps(12)
      })

      await test.step('Naming a third loader clip_one rebinds its links and unnames the first', async () => {
        await namedOutputs.nameOutput(loaderThree, 'CLIP', 'clip_one')
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await expectClipFrom(encodeTwo, loaderThree, getter('clip_one'))
        await softExpect
          .poll(() => namedOutputs.getLinkInto(encodeThree, 'clip'))
          .toMatchObject({ originId: String(loaderTwo) })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(encodeFour, 'clip'))
          .toMatchObject({ originId: String(loaderTwo) })
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderOne))
          .toEqual({ MODEL: [{ name: 'clip_one#1', label: 'clip_one#1' }] })
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderThree))
          .toEqual({ CLIP: [{ name: 'clip_one', label: 'clip_one' }] })
        await expectUndoSteps(13)
      })

      await test.step('Shift-dragging a nametag moves its links and name to another output', async () => {
        await namedOutputs.shiftDragOutputBadge(
          { nodeId: loaderTwo, slot: clipSlot },
          { nodeId: loaderOne, slot: 'CLIP' },
        )
        await expectClipFrom(encodeThree, loaderOne, getter('clip_the_second'))
        await expectClipFrom(encodeFour, loaderOne, getter('clip_the_second'))
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderOne))
          .toEqual({
            CLIP: [{ name: 'clip_the_second', label: 'clip_the_second' }],
            MODEL: [{ name: 'clip_one#1', label: 'clip_one#1' }],
          })
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderTwo))
          .toBeUndefined()
        await expectUndoSteps(14)
      })

      await test.step('Shift-dragging an output slot moves its links and name to another output', async () => {
        await namedOutputs.shiftDragOutputSlot(
          { nodeId: loaderThree, slotName: 'CLIP' },
          { nodeId: loaderTwo, slotName: 'CLIP' },
        )
        await expectClipFrom(encodeOne, loaderTwo, getter('clip_one'))
        await expectClipFrom(encodeTwo, loaderTwo, getter('clip_one'))
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderTwo))
          .toEqual({ CLIP: [{ name: 'clip_one', label: 'clip_one' }] })
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderThree))
          .toBeUndefined()
        await expectUndoSteps(15)
      })

      await test.step('Make Setter in the new source output slot menu moves the name and its links', async () => {
        await namedOutputs.openSlotMenu(loaderThree, 'output', 'CLIP')
        await namedOutputs.chooseMenuPath(
          'Make Setter',
          'clip_one (Load Checkpoint #2)',
        )
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await expectClipFrom(encodeTwo, loaderThree, getter('clip_one'))
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderThree))
          .toEqual({ CLIP: [{ name: 'clip_one', label: 'clip_one' }] })
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderTwo))
          .toBeUndefined()
        await expectUndoSteps(16)
      })

      await test.step('A second name on an output gets its own getter', async () => {
        await namedOutputs.nameOutput(loaderThree, 'CLIP', 'clip_alt')
        await namedOutputs.openSlotMenu(encodeThree, 'input', 'clip')
        await comfyPage.contextMenu.menuItem('Connect to Named Output').click()
        await softExpect(namedOutputs.innermostMenuItems()).toHaveText([
          'clip_alt (Load Checkpoint #3)',
          'clip_one (Load Checkpoint #3)',
          'clip_the_second (Load Checkpoint #1)',
        ])
        await namedOutputs.chooseMenuPath('clip_alt (Load Checkpoint #3)')
        await expectClipFrom(encodeThree, loaderThree, getter('clip_alt'))
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderThree))
          .toEqual({
            CLIP: [
              { name: 'clip_one', label: 'clip_one' },
              { name: 'clip_alt', label: 'clip_alt' },
            ],
          })
        await expectUndoSteps(18)
      })

      await test.step('Getters and Go to Setter in the slot menus frame the far end of a named link', async () => {
        await namedOutputs.keepingCamera(async () => {
          await namedOutputs.openSlotMenu(loaderThree, 'output', 'CLIP')
          await comfyPage.contextMenu.menuItem('Getters').click()
          await softExpect(namedOutputs.innermostMenuItems()).toHaveText([
            'clip_alt',
            'clip_one',
          ])
          await namedOutputs.chooseMenuPath(
            'clip_one',
            'CLIP Text Encode (Prompt) #5',
          )
          await softExpect
            .poll(() => namedOutputs.isNodeCenteredInView(encodeTwo))
            .toBe(true)
          await namedOutputs.openSlotMenu(encodeTwo, 'input', 'clip')
          await namedOutputs.chooseMenuPath('Go to Setter')
          await softExpect
            .poll(() => namedOutputs.isNodeCenteredInView(loaderThree))
            .toBe(true)
          await expectUndoSteps(18)
        })
      })

      await test.step('Shift-dragging a nametag onto a Reroute is refused, leaving its getter on its setter', async () => {
        await namedOutputs.shiftDragOutputBadge(
          { nodeId: loaderOne, slot: clipSlot },
          { nodeId: reroute, slot: 0 },
        )
        await expectClipFrom(encodeFour, loaderOne, getter('clip_the_second'))
        await softExpect
          .poll(() => namedOutputs.getOutputNames(reroute))
          .toBeUndefined()
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderOne))
          .toEqual({
            CLIP: [{ name: 'clip_the_second', label: 'clip_the_second' }],
            MODEL: [{ name: 'clip_one#1', label: 'clip_one#1' }],
          })
        await expectUndoSteps(18)
      })

      await test.step('A pasted setter takes the next free name for each of its names', async () => {
        await namedOutputs.duplicateNode(loaderThree, [1000, 0])
        await softExpect
          .poll(() => namedOutputs.getOutputNames(pastedLoader))
          .toEqual({
            CLIP: [
              { name: 'clip_one#2', label: 'clip_one#2' },
              { name: 'clip_alt#1', label: 'clip_alt#1' },
            ],
          })
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await namedOutputs.openSlotMenu(encodeFour, 'input', 'clip')
        await comfyPage.contextMenu.menuItem('Connect to Named Output').click()
        await softExpect(namedOutputs.innermostMenuItems()).toHaveText([
          'clip_alt (Load Checkpoint #3)',
          'clip_alt#1 (Load Checkpoint #9)',
          'clip_one (Load Checkpoint #3)',
          'clip_one#2 (Load Checkpoint #9)',
          'clip_the_second (Load Checkpoint #1)',
        ])
        await namedOutputs.chooseMenuPath('clip_one#2 (Load Checkpoint #9)')
        await expectClipFrom(encodeFour, pastedLoader, getter('clip_one#2'))
        await expectClipFrom(encodeOne, loaderThree, getter('clip_one'))
        await expectUndoSteps(20)
      })

      await test.step('Show Links shows every noodle again, keeping the names', async () => {
        const shown =
          (await namedOutputs.showOutputLinks(loaderThree, 'CLIP', [0, 1])) +
          (await namedOutputs.showOutputLinks(pastedLoader, 'CLIP', [1]))
        await expectClipFrom(encodeOne, loaderThree, { label: 'clip_one' })
        await expectClipFrom(encodeTwo, loaderThree, { label: 'clip_one' })
        await expectClipFrom(encodeThree, loaderThree, { label: 'clip_alt' })
        await expectClipFrom(encodeFour, pastedLoader, { label: 'clip_one#2' })
        await expectUndoSteps(20 + shown)
      })

      await test.step('Output names and link labels survive a reload', async () => {
        await comfyPage.workflow.reloadAndWaitForApp()
        await expectClipFrom(encodeOne, loaderThree, { label: 'clip_one' })
        await expectClipFrom(encodeFour, pastedLoader, { label: 'clip_one#2' })
        await softExpect
          .poll(() => namedOutputs.getOutputNames(loaderOne))
          .toEqual({
            CLIP: [{ name: 'clip_the_second', label: 'clip_the_second' }],
            MODEL: [{ name: 'clip_one#1', label: 'clip_one#1' }],
          })
        await softExpect
          .poll(() => namedOutputs.getOutputNames(pastedLoader))
          .toEqual({
            CLIP: [
              { name: 'clip_one#2', label: 'clip_one#2' },
              { name: 'clip_alt#1', label: 'clip_alt#1' },
            ],
          })
      })
    },
  )

  test.describe(`Slot toolbar in ${renderer}`, { tag }, () => {
    test.use({
      initialSettings: {
        'Comfy.UseNewMenu': 'Disabled',
        'Comfy.Canvas.SelectionToolbox': true,
      },
    })

    test('names an output inline, connects an empty input by name, and makes another output its setter', async ({
      comfyPage,
      namedOutputs,
    }) => {
      await comfyPage.workflow.loadWorkflow('links/named_outputs')
      const toolbox = comfyPage.selectionToolbox

      await test.step('Clicking an unconnected output offers Name Output, which names it inline', async () => {
        await namedOutputs.clickSlot(loaderThree, 'output', 'CLIP')
        await toolbox.getByRole('button', { name: 'Name Output' }).click()
        const field = toolbox.getByRole('textbox', { name: 'Name Output' })
        await field.fill('clip_three')
        await field.press('Enter')
        await expect(field).toBeHidden()
        await expect
          .poll(() => namedOutputs.getOutputNames(loaderThree))
          .toEqual({ CLIP: [{ name: 'clip_three', label: 'clip_three' }] })
      })

      await test.step('Clicking an empty input connects it to a named output with a hidden link', async () => {
        await namedOutputs.clickSlot(encodeTwo, 'input', 'clip')
        await toolbox
          .getByRole('button', { name: 'Connect to Named Output' })
          .click()
        await comfyPage.page
          .getByRole('menuitem', { name: 'clip_three (Load Checkpoint #3)' })
          .click()
        await expect
          .poll(() => namedOutputs.getLinkInto(encodeTwo, 'clip'))
          .toEqual({
            originId: String(loaderThree),
            originSlot: clipSlot,
            presentation: { hidden: true, label: 'clip_three' },
          })
        await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(2)
      })

      await test.step('Make Setter on another output moves the name and its hidden link to it', async () => {
        await namedOutputs.clickSlot(loaderOne, 'output', 'CLIP')
        await toolbox.getByRole('button', { name: 'Make Setter' }).click()
        await comfyPage.page
          .getByRole('menuitem', { name: 'clip_three (Load Checkpoint #3)' })
          .click()
        await expect
          .poll(() => namedOutputs.getLinkInto(encodeTwo, 'clip'))
          .toEqual({
            originId: String(loaderOne),
            originSlot: clipSlot,
            presentation: { hidden: true, label: 'clip_three' },
          })
        await expect
          .poll(() => namedOutputs.getOutputNames(loaderOne))
          .toEqual({ CLIP: [{ name: 'clip_three', label: 'clip_three' }] })
        await expect
          .poll(() => namedOutputs.getOutputNames(loaderThree))
          .toBeUndefined()
        await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(3)
      })

      await test.step('Go to Setter and Getters in the bar go between a getter and its setter', async () => {
        await namedOutputs.clickSlot(encodeTwo, 'input', 'clip')
        await toolbox.getByRole('button', { name: 'Go to Setter' }).click()
        await expect
          .poll(() => namedOutputs.isNodeCenteredInView(loaderOne))
          .toBe(true)
        await toolbox.getByRole('button', { name: 'Getters' }).click()
        await comfyPage.page
          .getByRole('menuitem', { name: 'CLIP Text Encode (Prompt) #5' })
          .click()
        await expect
          .poll(() => namedOutputs.isNodeCenteredInView(encodeTwo))
          .toBe(true)
        await expect(
          toolbox.getByRole('button', { name: 'Go to Setter' }),
        ).toBeVisible()
      })
    })
  })
}

test(
  "converts a node's outputs to named links and shows every hidden link from the canvas toolbar",
  { tag: ['@canvas', '@vue-nodes'] },
  async ({ comfyPage, namedOutputs }) => {
    await comfyPage.workflow.loadWorkflow('links/named_outputs_with_wire')
    await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)

    await test.step("Convert to Named Links hides the node's links as getters of its named outputs", async () => {
      await comfyPage.contextMenu
        .openForVueNode(
          comfyPage.vueNodes
            .getNodeLocator(String(loaderOne))
            .getByTestId('node-title'),
        )
        .then((menu) => menu.clickMenuItemExact('Convert to Named Links'))
      await expect
        .poll(() => namedOutputs.getLinkInto(encodeOne, 'clip'))
        .toEqual({
          originId: String(loaderOne),
          originSlot: clipSlot,
          presentation: { hidden: true, label: 'CLIP' },
        })
      await expect
        .poll(() => namedOutputs.getLinkInto(encodeTwo, 'clip'))
        .toEqual({
          originId: String(loaderTwo),
          originSlot: clipSlot,
          presentation: undefined,
        })
      await expect
        .poll(() => namedOutputs.getOutputNames(loaderOne))
        .toEqual({ CLIP: [{ name: 'CLIP', label: 'CLIP' }] })
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)
    })

    const linkVisibility = comfyPage.page.getByTestId(
      TestIds.canvas.toggleLinkVisibilityButton,
    )

    await test.step('The link visibility button cycles to showing all links without changing the workflow', async () => {
      await comfyPage.settings.setSetting('Comfy.Graph.CanvasMenu', true)
      await expect(linkVisibility).toHaveAccessibleName(
        'Links: hiding hidden links',
      )
      await linkVisibility.click()
      await expect(linkVisibility).toHaveAccessibleName('Links: showing all')
      await expect
        .poll(() =>
          comfyPage.settings.getSetting('Comfy.Canvas.RevealHiddenLinks'),
        )
        .toBe(true)
      await expect
        .poll(() => namedOutputs.getLinkInto(encodeOne, 'clip'))
        .toMatchObject({ presentation: { hidden: true, label: 'CLIP' } })
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)
    })

    await test.step('It then hides every link, and returns to hiding only hidden links', async () => {
      await linkVisibility.click()
      await expect(linkVisibility).toHaveAccessibleName('Links: hiding all')
      await expect
        .poll(() =>
          comfyPage.settings.getSetting('Comfy.Canvas.RevealHiddenLinks'),
        )
        .toBe(false)
      await linkVisibility.click()
      await expect(linkVisibility).toHaveAccessibleName(
        'Links: hiding hidden links',
      )
      await expect
        .poll(() => namedOutputs.getLinkInto(encodeOne, 'clip'))
        .toMatchObject({ presentation: { hidden: true, label: 'CLIP' } })
    })
  },
)
