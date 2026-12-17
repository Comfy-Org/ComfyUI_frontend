import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test } from '@e2e/fixtures/linkVisibilityFixture'

const loader = toNodeId(1)
const sampler = toNodeId(3)
const positive = toNodeId(4)
const negative = toNodeId(5)
const decodeInGroup = toNodeId(6)
const decodeOutsideGroup = toNodeId(8)

test.use({
  initialSettings: { 'Comfy.Workflow.ShowMissingNodesWarning': false }
})

test(
  'converts Use Everywhere broadcasts to named links without the pack and back with one undo',
  { tag: ['@canvas'] },
  async ({ comfyPage, namedOutputs }) => {
    await comfyPage.workflow.loadWorkflow('links/use_everywhere')
    await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)

    const softExpect = expect.configure({ soft: true })
    const relays = () =>
      comfyPage.page.evaluate(() =>
        window
          .app!.rootGraph.nodes.filter(
            ({ type }) => type === 'Anything Everywhere'
          )
          .map(({ title }) => title)
          .sort((a, b) => a.localeCompare(b))
      )
    const convertEntry = comfyPage.contextMenu.menuItem(
      'Convert Use Everywhere Broadcasts to Named Links'
    )

    await test.step('Converting from the canvas Repair menu replaces the active relays', async () => {
      const { x, y } = await comfyPage.canvasOps.canvasPosToClientPos([
        900, 900
      ])
      await comfyPage.page.mouse.click(x, y, { button: 'right' })
      await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      await convertEntry.click()
      await expect
        .poll(relays, { message: 'only the bypassed relay stays' })
        .toEqual(['Anything Everywhere (bypassed)'])
      await softExpect
        .poll(() => namedOutputs.getLinkInto(sampler, 'model'))
        .toEqual({
          originId: String(loader),
          originSlot: 0,
          presentation: { hidden: true, label: 'MODEL' }
        })
      await softExpect
        .poll(async () => [
          await namedOutputs.getLinkInto(positive, 'clip'),
          await namedOutputs.getLinkInto(negative, 'clip')
        ])
        .toEqual(
          Array(2).fill({
            originId: String(loader),
            originSlot: 1,
            presentation: { hidden: true, label: 'CLIP' }
          })
        )
      await softExpect
        .poll(() => namedOutputs.getLinkInto(decodeInGroup, 'vae'))
        .toEqual({
          originId: String(loader),
          originSlot: 2,
          presentation: { hidden: true, label: 'VAE' }
        })
      await softExpect
        .poll(() => namedOutputs.getLinkInto(decodeOutsideGroup, 'vae'), {
          message: 'the group restriction kept the outside decoder unfed'
        })
        .toBeUndefined()
      await softExpect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)
      await softExpect(
        comfyPage.toast.withText(
          'Converted 2 Use Everywhere broadcasters to named links'
        )
      ).toContainText('bypassed or muted (1)')
    })

    await test.step('One undo restores the relays and leaves the targets unwired', async () => {
      await comfyPage.keyboard.undo()
      await expect
        .poll(relays)
        .toEqual([
          'Anything Everywhere',
          'Anything Everywhere (bypassed)',
          'Anything Everywhere (group)'
        ])
      await softExpect
        .poll(() => namedOutputs.getLinkInto(sampler, 'model'))
        .toBeUndefined()
    })
  }
)
