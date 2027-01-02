import assert from 'node:assert/strict'

import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { UNASSIGNED_NODE_ID } from '@comfyorg/graph-model/nodeId'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import { getMiddlePoint } from '@e2e/fixtures/utils/litegraphUtils'
import { screenshotRegion } from '@e2e/fixtures/utils/screenshotRegion'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import type { Locator, Page } from '@playwright/test'

import { getSlotKey } from '@/renderer/core/layout/slots/slotIdentifier'

async function getCenter(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Slot bounding box not available')
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  }
}

async function getInputLinkDetails(
  page: Page,
  nodeId: NodeId,
  slotIndex: number,
) {
  return await page.evaluate(
    ([targetNodeId, targetSlot]) => {
      const app = window.app
      if (app === undefined) return null
      const graph = app.canvas.graph ?? app.graph

      const node = graph.getNodeById(targetNodeId)
      if (!node) return null

      const input = node.inputs[targetSlot]

      const linkId = input.link
      if (linkId == null) return null

      const link = graph.getLink(linkId)
      if (!link) return null

      return {
        id: link.id,
        originId: link.origin_id,
        originSlot:
          typeof link.origin_slot === 'string'
            ? Number.parseInt(link.origin_slot, 10)
            : link.origin_slot,
        targetId: link.target_id,
        targetSlot:
          typeof link.target_slot === 'string'
            ? Number.parseInt(link.target_slot, 10)
            : link.target_slot,
        parentId: link.parentId ?? null,
      }
    },
    [nodeId, slotIndex] as const,
  )
}

function slotLocator(
  page: Page,
  nodeId: NodeId,
  slotIndex: number,
  isInput: boolean,
) {
  const key = getSlotKey(nodeId, slotIndex, isInput)
  return page.locator(`[data-slot-key="${key}"]`)
}

function vueNodeOf(comfyPage: ComfyPage, nodeId: NodeId) {
  return comfyPage.vueNodes.getNodeLocator(String(nodeId))
}

async function expectVisibleAll(...locators: Locator[]) {
  await Promise.all(locators.map((l) => expect(l).toBeVisible()))
}

async function getSlotCenter(
  page: Page,
  nodeId: NodeId,
  slotIndex: number,
  isInput: boolean,
) {
  const locator = slotLocator(page, nodeId, slotIndex, isInput)
  await expect(locator).toBeVisible()
  return await getCenter(locator)
}

async function connectSlots(
  page: Page,
  from: { nodeId: NodeId; index: number },
  to: { nodeId: NodeId; index: number },
  nextFrame: () => Promise<void>,
) {
  const fromLoc = slotLocator(page, from.nodeId, from.index, false)
  const toLoc = slotLocator(page, to.nodeId, to.index, true)
  await expect(fromLoc).toBeVisible()
  await expect(toLoc).toBeAttached()
  // oxlint-disable-next-line playwright/no-force-option -- Slot dot's parent wrapper div intercepts actionability check on inner dot
  await fromLoc.dragTo(toLoc, { force: true })
  await nextFrame()
}

test.describe(
  'Vue Node Link Interaction',
  { tag: ['@screenshot', '@vue-nodes'] },
  () => {
    test.use({ initialSettings: { 'Comfy.Minimap.Visible': false } })

    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('vueNodes/simple-triple')
      await fitToViewInstant(comfyPage)
    })

    test('should show a link dragging out from a slot when dragging on a slot', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      expect(samplerNode).toBeTruthy()

      const slot = slotLocator(comfyPage.page, samplerNode.id, 0, false)
      await expect(slot).toBeVisible()

      const start = await getCenter(slot)

      const dragTarget = {
        x: start.x + 180,
        y: start.y + 140,
      }

      await comfyMouse.move(start)
      await comfyMouse.drag(dragTarget)
      await comfyPage.nextFrame()

      try {
        await expect(new Tooltip(comfyPage.page).open).toBeHidden()
        const region = await screenshotRegion(comfyPage.page, [
          vueNodeOf(comfyPage, samplerNode.id),
          dragTarget,
        ])
        await region.expectScreenshot('vue-node-dragging-link.png')
      } finally {
        await comfyMouse.drop()
      }
    })

    test('should create a link when dropping on a compatible slot', async ({
      comfyPage,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const vaeNode = await comfyPage.nodeOps.getNodeRefByType('VAEDecode')
      const samplerOutput = await samplerNode.getOutput(0)
      const vaeInput = await vaeNode.getInput(0)

      await connectSlots(
        comfyPage.page,
        { nodeId: samplerNode.id, index: 0 },
        { nodeId: vaeNode.id, index: 0 },
        () => comfyPage.nextFrame(),
      )

      await samplerOutput.expectLinkCount(1)
      await vaeInput.expectLinkCount(1)

      await expect
        .poll(() => getInputLinkDetails(comfyPage.page, vaeNode.id, 0))
        .toMatchObject({
          originId: samplerNode.id,
          originSlot: 0,
          targetId: vaeNode.id,
          targetSlot: 0,
        })
    })

    test('undo right after dropping a link on a slot removes that link', async ({
      comfyPage,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const vaeNode = await comfyPage.nodeOps.getNodeRefByType('VAEDecode')
      const vaeInput = await vaeNode.getInput(0)

      await connectSlots(
        comfyPage.page,
        { nodeId: samplerNode.id, index: 0 },
        { nodeId: vaeNode.id, index: 0 },
        () => comfyPage.nextFrame(),
      )
      await vaeInput.expectLinkCount(1)

      await comfyPage.keyboard.undo()

      await vaeInput.expectLinkCount(0)
    })

    test('should not create a link when slot types are incompatible', async ({
      comfyPage,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const clipNode =
        await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
      const samplerOutput = await samplerNode.getOutput(0)
      const clipInput = await clipNode.getInputByName('clip')

      const outputSlot = slotLocator(comfyPage.page, samplerNode.id, 0, false)
      const inputSlot = slotLocator(
        comfyPage.page,
        clipNode.id,
        clipInput.index,
        true,
      )
      await expectVisibleAll(outputSlot, inputSlot)

      // oxlint-disable-next-line playwright/no-force-option -- Slot dot's parent wrapper div intercepts actionability check on inner dot
      await outputSlot.dragTo(inputSlot, { force: true })
      await comfyPage.nextFrame()

      await samplerOutput.expectLinkCount(0)
      await clipInput.expectLinkCount(0)

      await expect
        .poll(() =>
          getInputLinkDetails(comfyPage.page, clipNode.id, clipInput.index),
        )
        .toBeNull()
    })

    test('should not create a link when dropping onto a slot on the same node', async ({
      comfyPage,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      expect(samplerNode).toBeTruthy()

      const samplerOutput = await samplerNode.getOutput(0)
      const samplerInput = await samplerNode.getInputByName('latent_image')

      const outputSlot = slotLocator(comfyPage.page, samplerNode.id, 0, false)
      const inputSlot = slotLocator(
        comfyPage.page,
        samplerNode.id,
        samplerInput.index,
        true,
      )
      await expectVisibleAll(outputSlot, inputSlot)

      // oxlint-disable-next-line playwright/no-force-option -- Slot dot's parent wrapper div intercepts actionability check on inner dot
      await outputSlot.dragTo(inputSlot, { force: true })
      await comfyPage.nextFrame()

      await samplerOutput.expectLinkCount(0)
      await samplerInput.expectLinkCount(0)
    })

    test('should reuse the existing origin when dragging an input link', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const vaeNode = await comfyPage.nodeOps.getNodeRefByType('VAEDecode')
      const samplerOutputCenter = await getSlotCenter(
        comfyPage.page,
        samplerNode.id,
        0,
        false,
      )
      const vaeInputCenter = await getSlotCenter(
        comfyPage.page,
        vaeNode.id,
        0,
        true,
      )

      await comfyMouse.move(samplerOutputCenter)
      await comfyMouse.drag(vaeInputCenter)
      await comfyMouse.drop()

      const dragTarget = {
        x: vaeInputCenter.x + 160,
        y: vaeInputCenter.y - 100,
      }

      await comfyMouse.move(vaeInputCenter)
      await comfyMouse.drag(dragTarget)
      const region = await screenshotRegion(comfyPage.page, [
        vueNodeOf(comfyPage, samplerNode.id),
        vueNodeOf(comfyPage, vaeNode.id),
        dragTarget,
      ])
      await region.expectScreenshot('vue-node-input-drag-reuses-origin.png')
      await comfyMouse.drop()
    })

    test('ctrl+alt drag from an input starts a fresh link', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const vaeNode = await comfyPage.nodeOps.getNodeRefByType('VAEDecode')
      const samplerOutput = await samplerNode.getOutput(0)
      const vaeInput = await vaeNode.getInput(0)

      const samplerOutputCenter = await getSlotCenter(
        comfyPage.page,
        samplerNode.id,
        0,
        false,
      )
      const vaeInputCenter = await getSlotCenter(
        comfyPage.page,
        vaeNode.id,
        0,
        true,
      )

      await comfyMouse.move(samplerOutputCenter)
      await comfyMouse.drag(vaeInputCenter)
      await comfyMouse.drop()

      await comfyPage.nextFrame()

      const dragTarget = {
        x: vaeInputCenter.x + 140,
        y: vaeInputCenter.y - 110,
      }

      await comfyMouse.move(vaeInputCenter)
      await comfyPage.page.keyboard.down('Control')
      await comfyPage.page.keyboard.down('Alt')

      try {
        await comfyMouse.drag(dragTarget)
        const region = await screenshotRegion(comfyPage.page, [
          vueNodeOf(comfyPage, samplerNode.id),
          vueNodeOf(comfyPage, vaeNode.id),
          dragTarget,
        ])
        await region.expectScreenshot('vue-node-input-drag-ctrl-alt.png')
      } finally {
        await comfyMouse.drop().catch(() => {})
        await comfyPage.page.keyboard.up('Alt').catch(() => {})
        await comfyPage.page.keyboard.up('Control').catch(() => {})
      }

      await comfyPage.nextFrame()

      await vaeInput.expectLinkCount(0)
      await samplerOutput.expectLinkCount(0)
    })

    test('dropping an input link back on its slot restores the original connection', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const vaeNode = await comfyPage.nodeOps.getNodeRefByType('VAEDecode')
      const samplerOutput = await samplerNode.getOutput(0)
      const vaeInput = await vaeNode.getInput(0)

      const samplerOutputCenter = await getSlotCenter(
        comfyPage.page,
        samplerNode.id,
        0,
        false,
      )
      const vaeInputCenter = await getSlotCenter(
        comfyPage.page,
        vaeNode.id,
        0,
        true,
      )

      await comfyMouse.move(samplerOutputCenter)
      try {
        await comfyMouse.drag(vaeInputCenter)
      } finally {
        await comfyMouse.drop()
      }

      await expect
        .poll(() => getInputLinkDetails(comfyPage.page, vaeNode.id, 0))
        .not.toBeNull()

      const originalLink = await getInputLinkDetails(
        comfyPage.page,
        vaeNode.id,
        0,
      )

      const dragTarget = {
        x: vaeInputCenter.x + 150,
        y: vaeInputCenter.y - 100,
      }

      // To prevent needing a screenshot expectation for whether the link's off
      const vaeInputLocator = slotLocator(comfyPage.page, vaeNode.id, 0, true)
      await expect
        .poll(async () => {
          const inputBox = await vaeInputLocator.boundingBox()
          if (!inputBox) return false
          const isOutsideX =
            dragTarget.x < inputBox.x ||
            dragTarget.x > inputBox.x + inputBox.width
          const isOutsideY =
            dragTarget.y < inputBox.y ||
            dragTarget.y > inputBox.y + inputBox.height
          return isOutsideX || isOutsideY
        })
        .toBe(true)

      await comfyMouse.move(vaeInputCenter)
      await comfyMouse.drag(dragTarget)
      await comfyMouse.move(vaeInputCenter)
      await comfyMouse.drop()

      await expect
        .poll(() => getInputLinkDetails(comfyPage.page, vaeNode.id, 0))
        .toMatchObject({
          originId: originalLink!.originId,
          originSlot: originalLink!.originSlot,
          targetId: originalLink!.targetId,
          targetSlot: originalLink!.targetSlot,
          parentId: originalLink!.parentId,
        })
      await samplerOutput.expectLinkCount(1)
      await vaeInput.expectLinkCount(1)
    })

    test('rerouted input drag preview remains anchored to reroute', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const vaeNode = await comfyPage.nodeOps.getNodeRefByType('VAEDecode')

      const samplerOutput = await samplerNode.getOutput(0)
      const vaeInput = await vaeNode.getInput(0)

      await connectSlots(
        comfyPage.page,
        { nodeId: samplerNode.id, index: 0 },
        { nodeId: vaeNode.id, index: 0 },
        () => comfyPage.nextFrame(),
      )

      const outputPosition = await samplerOutput.getPosition()
      const inputPosition = await vaeInput.getPosition()
      const reroutePoint = getMiddlePoint(outputPosition, inputPosition)

      await comfyPage.page.evaluate(
        ([targetNodeId, targetSlot, clientPoint]) => {
          const app = window.app
          if (app === undefined) throw new Error('App not available')
          const graph = app.canvas.graph ?? app.graph
          const node = graph.getNodeById(targetNodeId)
          if (!node) throw new Error('Target node not found')
          const input = node.inputs[targetSlot]

          const linkId = input.link
          if (linkId == null) throw new Error('Expected existing link on input')
          const link = graph.getLink(linkId)
          if (!link) throw new Error('Link not found')

          const pos = app.canvas.ds.convertCanvasToOffset([
            clientPoint.x,
            clientPoint.y,
          ])
          graph.createReroute(pos, link)
        },
        [vaeNode.id, 0, reroutePoint] as const,
      )

      await comfyPage.nextFrame()

      const vaeInputCenter = await getSlotCenter(
        comfyPage.page,
        vaeNode.id,
        0,
        true,
      )
      const dragTarget = {
        x: vaeInputCenter.x + 160,
        y: vaeInputCenter.y - 120,
      }

      try {
        await comfyMouse.move(vaeInputCenter)
        await comfyMouse.drag(dragTarget)
        const region = await screenshotRegion(comfyPage.page, [
          vueNodeOf(comfyPage, samplerNode.id),
          vueNodeOf(comfyPage, vaeNode.id),
          dragTarget,
        ])
        await region.expectScreenshot('vue-node-reroute-input-drag.png')
        await comfyMouse.move(vaeInputCenter)
        await comfyMouse.drop()
      } catch (error) {
        await comfyMouse.drop().catch(() => {})
        throw error
      }

      await expect
        .poll(() => getInputLinkDetails(comfyPage.page, vaeNode.id, 0))
        .toMatchObject({
          originId: samplerNode.id,
        })
      await expect
        .poll(async () => {
          const link = await getInputLinkDetails(comfyPage.page, vaeNode.id, 0)
          return link?.parentId
        })
        .not.toBeNull()
    })

    test('rerouted output shift-drag preview remains anchored to reroute', async ({
      comfyPage,
      comfyMouse,
    }) => {
      await fitToViewInstant(comfyPage, { zoom: 0.6 })
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const vaeNode = await comfyPage.nodeOps.getNodeRefByType('VAEDecode')
      const samplerOutput = await samplerNode.getOutput(0)
      const vaeInput = await vaeNode.getInput(0)

      await connectSlots(
        comfyPage.page,
        { nodeId: samplerNode.id, index: 0 },
        { nodeId: vaeNode.id, index: 0 },
        () => comfyPage.nextFrame(),
      )

      const outputPosition = await samplerOutput.getPosition()
      const inputPosition = await vaeInput.getPosition()
      const reroutePoint = getMiddlePoint(outputPosition, inputPosition)

      await comfyPage.page.evaluate(
        ([targetNodeId, targetSlot, clientPoint]) => {
          const app = window.app
          if (app === undefined) throw new Error('App not available')
          const graph = app.canvas.graph ?? app.graph
          const node = graph.getNodeById(targetNodeId)
          if (!node) throw new Error('Target node not found')
          const input = node.inputs[targetSlot]

          const linkId = input.link
          if (linkId == null) throw new Error('Expected existing link on input')
          const link = graph.getLink(linkId)
          if (!link) throw new Error('Link not found')

          const pos = app.canvas.ds.convertCanvasToOffset([
            clientPoint.x,
            clientPoint.y,
          ])
          graph.createReroute(pos, link)
        },
        [vaeNode.id, 0, reroutePoint] as const,
      )

      await comfyPage.nextFrame()

      const outputCenter = await getSlotCenter(
        comfyPage.page,
        samplerNode.id,
        0,
        false,
      )
      const dragTarget = {
        x: outputCenter.x + 150,
        y: outputCenter.y - 100,
      }

      let dropPending = false
      let shiftHeld = false
      try {
        await comfyMouse.move(outputCenter)
        await comfyPage.page.keyboard.down('Shift')
        shiftHeld = true
        dropPending = true
        await comfyMouse.drag(dragTarget)
        const region = await screenshotRegion(comfyPage.page, [
          vueNodeOf(comfyPage, samplerNode.id),
          vueNodeOf(comfyPage, vaeNode.id),
          dragTarget,
        ])
        await region.expectScreenshot('vue-node-reroute-output-shift-drag.png')
        await comfyMouse.move(outputCenter)
        await comfyMouse.drop()
        dropPending = false
      } finally {
        if (dropPending) await comfyMouse.drop().catch(() => {})
        if (shiftHeld) await comfyPage.page.keyboard.up('Shift').catch(() => {})
      }

      await expect
        .poll(() => getInputLinkDetails(comfyPage.page, vaeNode.id, 0))
        .toMatchObject({
          originId: samplerNode.id,
        })
      await expect
        .poll(async () => {
          const link = await getInputLinkDetails(comfyPage.page, vaeNode.id, 0)
          return link?.parentId
        })
        .not.toBeNull()
    })

    test('dragging input to input drags existing link', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const clipNode =
        await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const positiveInput = await samplerNode.getInputByName('positive')
      const negativeInput = await samplerNode.getInputByName('negative')

      // Step 1: Connect CLIP's only output to KSampler's positive input.
      await connectSlots(
        comfyPage.page,
        { nodeId: clipNode.id, index: 0 },
        { nodeId: samplerNode.id, index: positiveInput.index },
        () => comfyPage.nextFrame(),
      )

      // Verify the initial CLIP -> KSampler positive link.
      await expect
        .poll(() =>
          getInputLinkDetails(
            comfyPage.page,
            samplerNode.id,
            positiveInput.index,
          ),
        )
        .toMatchObject({
          originId: clipNode.id,
          targetId: samplerNode.id,
          targetSlot: positiveInput.index,
        })

      // Step 2: Drag the link from KSampler's positive input to negative.
      const input2Center = await getSlotCenter(
        comfyPage.page,
        samplerNode.id,
        positiveInput.index,
        true,
      )
      const input3Center = await getSlotCenter(
        comfyPage.page,
        samplerNode.id,
        negativeInput.index,
        true,
      )

      await comfyMouse.move(input2Center)
      await comfyMouse.drag(input3Center)
      await comfyMouse.drop()

      // Expect the old positive link to be removed.
      await expect
        .poll(() =>
          getInputLinkDetails(
            comfyPage.page,
            samplerNode.id,
            positiveInput.index,
          ),
        )
        .toBeNull()

      // Expect a new negative link from CLIP.
      await expect
        .poll(() =>
          getInputLinkDetails(
            comfyPage.page,
            samplerNode.id,
            negativeInput.index,
          ),
        )
        .toMatchObject({
          originId: clipNode.id,
          targetId: samplerNode.id,
          targetSlot: negativeInput.index,
        })
    })

    test('shift-dragging an output with multiple links should drag all links', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const clipNode =
        await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const clipOutput = await clipNode.getOutput(0)

      await connectSlots(
        comfyPage.page,
        { nodeId: clipNode.id, index: 0 },
        { nodeId: samplerNode.id, index: 1 },
        () => comfyPage.nextFrame(),
      )
      await connectSlots(
        comfyPage.page,
        { nodeId: clipNode.id, index: 0 },
        { nodeId: samplerNode.id, index: 2 },
        () => comfyPage.nextFrame(),
      )

      await clipOutput.expectLinkCount(2)

      const outputCenter = await getSlotCenter(
        comfyPage.page,
        clipNode.id,
        0,
        false,
      )
      const dragTarget = {
        x: outputCenter.x + 40,
        y: outputCenter.y - 140,
      }

      let dropPending = false
      let shiftHeld = false
      try {
        await comfyMouse.move(outputCenter)
        await comfyPage.page.keyboard.down('Shift')
        shiftHeld = true
        await comfyMouse.drag(dragTarget)
        dropPending = true

        const region = await screenshotRegion(comfyPage.page, [
          vueNodeOf(comfyPage, clipNode.id),
          vueNodeOf(comfyPage, samplerNode.id),
          dragTarget,
        ])
        await region.expectScreenshot('vue-node-shift-output-multi-link.png')
      } finally {
        if (dropPending) await comfyMouse.drop().catch(() => {})
        if (shiftHeld) await comfyPage.page.keyboard.up('Shift').catch(() => {})
      }
    })

    test('should snap to node center while dragging and link on drop', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const clipNode =
        await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const positiveInput = await samplerNode.getInputByName('positive')
      const negativeInput = await samplerNode.getInputByName('negative')
      const clipOutputCenter = await getSlotCenter(
        comfyPage.page,
        clipNode.id,
        0,
        false,
      )

      const samplerVue = comfyPage.vueNodes.getNodeLocator(
        String(samplerNode.id),
      )
      await expect(samplerVue).toBeVisible()
      const samplerCenter = await getCenter(samplerVue)

      await comfyMouse.move(clipOutputCenter)
      await comfyMouse.drag(samplerCenter)

      const region = await screenshotRegion(comfyPage.page, [
        vueNodeOf(comfyPage, clipNode.id),
        samplerVue,
      ])
      await region.expectScreenshot('vue-node-snap-to-node.png')

      await comfyMouse.drop()

      await expect
        .poll(async () => {
          const link1 = await getInputLinkDetails(
            comfyPage.page,
            samplerNode.id,
            positiveInput.index,
          )
          const link2 = await getInputLinkDetails(
            comfyPage.page,
            samplerNode.id,
            negativeInput.index,
          )
          return link1 ?? link2
        })
        .toMatchObject({
          originId: clipNode.id,
          targetId: samplerNode.id,
        })
    })

    test('should snap to a specific compatible slot when targeting it', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const clipNode =
        await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const negativeInput = await samplerNode.getInputByName('negative')
      const clipOutputCenter = await getSlotCenter(
        comfyPage.page,
        clipNode.id,
        0,
        false,
      )
      const samplerInput3Center = await getSlotCenter(
        comfyPage.page,
        samplerNode.id,
        negativeInput.index,
        true,
      )

      await comfyMouse.move(clipOutputCenter)
      await comfyMouse.drag(samplerInput3Center)

      const region = await screenshotRegion(comfyPage.page, [
        vueNodeOf(comfyPage, clipNode.id),
        vueNodeOf(comfyPage, samplerNode.id),
      ])
      await region.expectScreenshot('vue-node-snap-to-slot.png')

      await comfyMouse.drop()

      await expect
        .poll(() =>
          getInputLinkDetails(
            comfyPage.page,
            samplerNode.id,
            negativeInput.index,
          ),
        )
        .toMatchObject({
          originId: clipNode.id,
          targetId: samplerNode.id,
          targetSlot: negativeInput.index,
        })
    })

    test('should batch disconnect all links with ctrl+alt+click on slot', async ({
      comfyPage,
    }) => {
      const clipNode =
        await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const positiveInput = await samplerNode.getInputByName('positive')
      const negativeInput = await samplerNode.getInputByName('negative')
      await connectSlots(
        comfyPage.page,
        { nodeId: clipNode.id, index: 0 },
        { nodeId: samplerNode.id, index: positiveInput.index },
        () => comfyPage.nextFrame(),
      )
      await connectSlots(
        comfyPage.page,
        { nodeId: clipNode.id, index: 0 },
        { nodeId: samplerNode.id, index: negativeInput.index },
        () => comfyPage.nextFrame(),
      )

      const clipOutput = await clipNode.getOutput(0)
      await clipOutput.expectLinkCount(2)

      const clipOutputSlot = slotLocator(comfyPage.page, clipNode.id, 0, false)

      await clipOutputSlot.dispatchEvent('pointerdown', {
        button: 0,
        buttons: 1,
        ctrlKey: true,
        altKey: true,
        shiftKey: false,
        bubbles: true,
        cancelable: true,
      })

      await clipOutput.expectLinkCount(0)
    })

    test.describe('Release actions (Shift-drop)', () => {
      test('Context menu opens and endpoint is pinned on Shift-drop', async ({
        comfyPage,
        comfyMouse,
      }) => {
        await comfyPage.settings.setSetting(
          'Comfy.LinkRelease.ActionShift',
          'context menu',
        )

        const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
        expect(samplerNode).toBeTruthy()

        const outputCenter = await getSlotCenter(
          comfyPage.page,
          samplerNode.id,
          0,
          false,
        )

        const dropPos = { x: outputCenter.x + 90, y: outputCenter.y - 70 }

        await comfyMouse.move(outputCenter)
        await comfyPage.page.keyboard.down('Shift')
        try {
          await comfyMouse.drag(dropPos)
          await comfyMouse.drop()
        } finally {
          await comfyPage.page.keyboard.up('Shift').catch(() => {})
        }

        // Context menu should be visible
        const contextMenu = comfyPage.page.locator('.litecontextmenu')
        await expect(contextMenu).toBeVisible()

        // Pinned endpoint should not change with mouse movement while menu is open
        await expect
          .poll(() =>
            comfyPage.page.evaluate(() => {
              if (window.app === undefined) return null
              const snap = window.app.canvas.linkConnector.state.snapLinksPos
              return Array.isArray(snap) ? [snap[0], snap[1]] : null
            }),
          )
          .not.toBeNull()

        const before = await comfyPage.page.evaluate(() => {
          if (window.app === undefined) return null
          const snap = window.app.canvas.linkConnector.state.snapLinksPos
          return Array.isArray(snap) ? [snap[0], snap[1]] : null
        })

        // Move mouse elsewhere and verify snap position is unchanged
        await comfyMouse.move({ x: dropPos.x + 160, y: dropPos.y + 100 })
        await expect
          .poll(() =>
            comfyPage.page.evaluate(() => {
              if (window.app === undefined) return null
              const snap = window.app.canvas.linkConnector.state.snapLinksPos
              return Array.isArray(snap) ? [snap[0], snap[1]] : null
            }),
          )
          .toEqual(before)
      })

      test('Context menu -> Search pre-filters by link type and connects after selection', async ({
        comfyPage,
        comfyMouse,
      }) => {
        await comfyPage.settings.setSetting(
          'Comfy.LinkRelease.ActionShift',
          'context menu',
        )
        await comfyPage.settings.setSetting(
          'Comfy.NodeSearchBoxImpl',
          'v1 (legacy)',
        )

        const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
        expect(samplerNode).toBeTruthy()

        const outputCenter = await getSlotCenter(
          comfyPage.page,
          samplerNode.id,
          0,
          false,
        )
        const dropPos = { x: outputCenter.x + 200, y: outputCenter.y - 100 }

        await comfyMouse.move(outputCenter)
        await comfyPage.page.keyboard.down('Shift')
        try {
          await comfyMouse.drag(dropPos)
          await comfyMouse.drop()
        } finally {
          await comfyPage.page.keyboard.up('Shift').catch(() => {})
        }

        // Open Search from the context menu
        await comfyPage.contextMenu.clickMenuItem('Search')
        await comfyPage.nextFrame()

        // Search box opens with prefilled type filter based on link type (LATENT)
        await expect(comfyPage.searchBox.input).toBeVisible()
        const chips = comfyPage.searchBox.filterChips
        // Ensure at least one filter chip exists and it matches the link type
        await expect(chips.first()).toBeVisible()
        await expect(chips.first()).toContainText('LATENT')

        // Choose a compatible node and verify it auto-connects
        await comfyPage.searchBox.fillAndSelectFirstNode('VAEDecode')

        // KSampler output should now have an outgoing link
        const samplerOutput = await samplerNode.getOutput(0)
        await samplerOutput.expectLinkCount(1)

        // One of the VAEDecode nodes should have an incoming link on input[0]
        await expect
          .poll(async () => {
            const vaeNodes =
              await comfyPage.nodeOps.getNodeRefsByType('VAEDecode')
            for (const vae of vaeNodes) {
              const details = await getInputLinkDetails(
                comfyPage.page,
                vae.id,
                0,
              )
              if (details) return details.originId
            }
            return null
          })
          .toBe(samplerNode.id)
      })

      test('Search box opens on Shift-drop and connects after selection', async ({
        comfyPage,
        comfyMouse,
      }) => {
        await comfyPage.settings.setSetting(
          'Comfy.LinkRelease.ActionShift',
          'search box',
        )
        await comfyPage.settings.setSetting(
          'Comfy.NodeSearchBoxImpl',
          'v1 (legacy)',
        )

        const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
        expect(samplerNode).toBeTruthy()

        const outputCenter = await getSlotCenter(
          comfyPage.page,
          samplerNode.id,
          0,
          false,
        )
        const dropPos = { x: outputCenter.x + 140, y: outputCenter.y - 100 }

        await comfyMouse.move(outputCenter)
        await comfyPage.page.keyboard.down('Shift')
        try {
          await comfyMouse.drag(dropPos)
          await comfyMouse.drop()
        } finally {
          await comfyPage.page.keyboard.up('Shift').catch(() => {})
        }

        // Search box should open directly
        await expect(comfyPage.searchBox.input).toBeVisible()
        await expect(comfyPage.searchBox.filterChips.first()).toContainText(
          'LATENT',
        )

        // Select a compatible node and verify connection
        await comfyPage.searchBox.fillAndSelectFirstNode('VAEDecode')

        const samplerOutput = await samplerNode.getOutput(0)
        await samplerOutput.expectLinkCount(1)

        await expect
          .poll(async () => {
            const vaeNodes =
              await comfyPage.nodeOps.getNodeRefsByType('VAEDecode')
            for (const vae of vaeNodes) {
              const details = await getInputLinkDetails(
                comfyPage.page,
                vae.id,
                0,
              )
              if (details) return details.originId
            }
            return null
          })
          .toBe(samplerNode.id)
      })
    })

    test('Dragging from subgraph input connects to correct slot', async ({
      comfyPage,
      comfyMouse,
    }) => {
      // Setup workflow with a KSampler node
      await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
      await comfyPage.nodeOps.waitForGraphNodes(0)
      await comfyPage.searchBoxV2.addNode('KSampler')
      await comfyPage.nodeOps.waitForGraphNodes(1)

      // Convert the KSampler node to a subgraph
      let ksamplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      await comfyPage.vueNodes.selectNode(String(ksamplerNode.id))
      await comfyPage.command.executeCommand('Comfy.Graph.ConvertToSubgraph')

      // Enter the subgraph
      await comfyPage.vueNodes.enterSubgraph()
      await fitToViewInstant(comfyPage)

      // Get the KSampler node inside the subgraph
      ksamplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler', true)
      const positiveInput = await ksamplerNode.getInputByName('positive')
      const negativeInput = await ksamplerNode.getInputByName('negative')

      const positiveInputPos = await getSlotCenter(
        comfyPage.page,
        ksamplerNode.id,
        positiveInput.index,
        true,
      )

      const sourceSlot = await comfyPage.subgraph.getInputSlot()
      const calculatedSourcePos = await sourceSlot.getOpenSlotPosition()

      await comfyMouse.move(calculatedSourcePos)
      await comfyMouse.drag(positiveInputPos)
      await comfyMouse.drop()

      // Verify connection went to the correct slot
      await positiveInput.expectLinkCount(1)
      await negativeInput.expectLinkCount(0)
    })
  },
)

test.describe('Vue Node Widget Link Position', { tag: '@vue-nodes' }, () => {
  test('should keep widget-input link aligned after persisted-workflow reload', async ({
    comfyPage,
  }) => {
    test.setTimeout(30000)

    await comfyPage.workflow.loadWorkflow(
      'vueNodes/ksampler-denoise-widget-link',
    )
    await comfyPage.workflow.waitForDraftPersisted()
    await comfyPage.workflow.reloadAndWaitForApp()

    const ksampler = await comfyPage.page.evaluate(() => {
      const node = window.app!.graph.nodes.find((n) => n.type === 'KSampler')
      if (!node) return null
      const findIndex = (name: string) =>
        node.inputs.findIndex(
          (input) => input.name === name || input.widget?.name === name,
        )
      return {
        id: node.id,
        denoiseIndex: findIndex('denoise'),
        schedulerIndex: findIndex('scheduler'),
      }
    })
    assert(ksampler, 'KSampler should be present in fixture')
    expect(
      ksampler.denoiseIndex,
      'denoise input slot not found',
    ).toBeGreaterThanOrEqual(0)
    expect(
      ksampler.schedulerIndex,
      'scheduler input slot not found',
    ).toBeGreaterThanOrEqual(0)

    const denoiseSlot = slotLocator(
      comfyPage.page,
      ksampler.id,
      ksampler.denoiseIndex,
      true,
    )
    const schedulerSlot = slotLocator(
      comfyPage.page,
      ksampler.id,
      ksampler.schedulerIndex,
      true,
    )
    await expect(denoiseSlot).toBeVisible()
    await expect(schedulerSlot).toBeAttached()

    await expect
      .poll(() =>
        getInputLinkDetails(comfyPage.page, ksampler.id, ksampler.denoiseIndex),
      )
      .toMatchObject({
        targetId: ksampler.id,
        targetSlot: ksampler.denoiseIndex,
      })

    // If the regression returns, getInputPos stays stale relative to the
    // grown slot DOM and the endpoint drifts toward scheduler. Re-read
    // positions each retry so layout settle doesn't cause flakes.
    await expect(async () => {
      const linkEnd = await comfyPage.page.evaluate(
        ([nodeId, targetSlotIndex]) => {
          const node = window.app!.graph.getNodeById(nodeId)
          if (!node) return null
          const slotPos = node.getInputPos(targetSlotIndex)
          const [cx, cy] = window.app!.canvas.ds.convertOffsetToCanvas([
            slotPos[0],
            slotPos[1],
          ])
          const rect = window.app!.canvas.canvas.getBoundingClientRect()
          return { x: cx + rect.left, y: cy + rect.top }
        },
        [ksampler.id, ksampler.denoiseIndex] as const,
      )
      expect(linkEnd, 'link endpoint should resolve').not.toBeNull()

      const denoiseCenter = await getCenter(denoiseSlot)
      const schedulerCenter = await getCenter(schedulerSlot)
      const distToDenoise = Math.hypot(
        linkEnd!.x - denoiseCenter.x,
        linkEnd!.y - denoiseCenter.y,
      )
      const rowGap = Math.hypot(
        denoiseCenter.x - schedulerCenter.x,
        denoiseCenter.y - schedulerCenter.y,
      )

      // Bound at rowGap / 4 - half the inter-slot midpoint, so any drift
      // toward scheduler fails well before reaching it.
      expect(
        distToDenoise,
        `Link endpoint (${linkEnd!.x.toFixed(1)}, ${linkEnd!.y.toFixed(1)}) is ` +
          `${distToDenoise.toFixed(1)}px from denoise — should be within ` +
          `${(rowGap / 4).toFixed(1)}px (quarter of inter-slot gap ${rowGap.toFixed(1)}px)`,
      ).toBeLessThan(rowGap / 4)
    }).toPass({ timeout: 5000 })
  })
})

test(
  'Fast disconnection support',
  { tag: '@vue-nodes' },
  async ({ comfyMouse, comfyPage }) => {
    async function performDisconnect(
      slot: Locator,
      isFast: boolean,
      slowOffset: { x: number; y?: number } = { x: -80 },
    ) {
      await comfyMouse.dragElementBy(slot, isFast ? { x: -30 } : slowOffset)

      if (!isFast) {
        await expect(comfyPage.contextMenu.litegraphContextMenu).toBeVisible()
        await comfyMouse.click(100, 100)
      }
      const isConnected = () => comfyPage.vueNodes.isSlotConnected(slot)
      await expect.poll(isConnected).toBe(false)
      await expect(comfyPage.contextMenu.litegraphContextMenu).toBeHidden()
    }

    const ksamplerLocator = comfyPage.vueNodes.getNodeByTitle('KSampler')
    const ksampler = new VueNodeFixture(ksamplerLocator)
    await comfyMouse.dragElementBy(ksampler.title, { x: 100 })

    await test.step('Disconnection with normal links', async () => {
      await performDisconnect(ksampler.getSlot('model'), true)
      await performDisconnect(ksampler.getSlot('positive'), false)
    })

    await test.step('Create subgraph', async () => {
      await ksampler.title.click()
      await comfyPage.page.keyboard.press('Control+Shift+e')
      await comfyPage.vueNodes.enterSubgraph()
    })

    await test.step('Disconnection with subgraph IO', async () => {
      await performDisconnect(ksampler.getSlot('negative'), true)
      await performDisconnect(ksampler.getSlot('latent_image'), false, {
        x: -80,
        y: 300,
      })
    })
  },
)

test.describe(
  'Vue Node canvas-started link drag',
  { tag: '@vue-nodes' },
  () => {
    test.use({ initialSettings: { 'Comfy.Minimap.Visible': false } })

    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('vueNodes/simple-triple')
      await fitToViewInstant(comfyPage)
    })

    const dragSources = [
      {
        source: 'link segment',
        grabPoint: (linkId: LinkId) => {
          const link = window.app!.graph.getLink(linkId)!
          return [link._pos[0], link._pos[1]] satisfies [number, number]
        },
      },
      {
        source: 'reroute',
        grabPoint: (linkId: LinkId) => {
          const graph = window.app!.graph
          const link = graph.getLink(linkId)!
          const reroute = graph.createReroute(
            [link._pos[0], link._pos[1]],
            link,
          )!
          return [reroute.pos[0], reroute.pos[1]] satisfies [number, number]
        },
      },
    ]

    for (const { source, grabPoint } of dragSources) {
      test(`shift-dragging a ${source} snaps to a free compatible input`, async ({
        comfyPage,
        comfyMouse,
      }) => {
        const clipNode =
          await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
        const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
        const positiveInput = await samplerNode.getInputByName('positive')
        const negativeInput = await samplerNode.getInputByName('negative')
        await connectSlots(
          comfyPage.page,
          { nodeId: clipNode.id, index: 0 },
          { nodeId: samplerNode.id, index: positiveInput.index },
          () => comfyPage.nextFrame(),
        )
        const positiveLink = await getInputLinkDetails(
          comfyPage.page,
          samplerNode.id,
          positiveInput.index,
        )
        expect(positiveLink, 'CLIP should feed positive').not.toBeNull()

        const grabCanvasPoint = await comfyPage.page.evaluate(
          grabPoint,
          positiveLink!.id,
        )
        await comfyPage.nextFrame()
        const grab =
          await comfyPage.canvasOps.canvasPosToClientPos(grabCanvasPoint)
        const negativeCenter = await getSlotCenter(
          comfyPage.page,
          samplerNode.id,
          negativeInput.index,
          true,
        )
        const samplerCenter = await getCenter(
          vueNodeOf(comfyPage, samplerNode.id),
        )

        await comfyMouse.move(grab)
        await comfyPage.page.keyboard.down('Shift')
        try {
          await comfyMouse.drag(samplerCenter)

          await expect
            .poll(
              () =>
                comfyPage.page.evaluate(({ x, y }) => {
                  const pos = window.app!.canvas._highlight_pos
                  if (!pos) return Infinity
                  const [hx, hy] = window.app!.canvasPosToClientPos(pos)
                  return Math.hypot(hx - x, hy - y)
                }, negativeCenter),
              { message: 'the dragged link should snap to the negative input' },
            )
            .toBeLessThan(3)

          await comfyMouse.drop()
        } finally {
          await comfyPage.page.keyboard.up('Shift').catch(() => {})
        }

        await expect
          .poll(() =>
            getInputLinkDetails(
              comfyPage.page,
              samplerNode.id,
              negativeInput.index,
            ),
          )
          .toMatchObject({ originId: clipNode.id, originSlot: 0 })
        await expect
          .poll(() =>
            getInputLinkDetails(
              comfyPage.page,
              samplerNode.id,
              positiveInput.index,
            ),
          )
          .toMatchObject({ id: positiveLink!.id })
      })
    }

    test('shift-dragging a link over an input label snaps to that input', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const clipNode =
        await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const positiveInput = await samplerNode.getInputByName('positive')
      const negativeInput = await samplerNode.getInputByName('negative')
      await connectSlots(
        comfyPage.page,
        { nodeId: clipNode.id, index: 0 },
        { nodeId: samplerNode.id, index: positiveInput.index },
        () => comfyPage.nextFrame(),
      )
      const positiveLink = await getInputLinkDetails(
        comfyPage.page,
        samplerNode.id,
        positiveInput.index,
      )
      expect(positiveLink, 'CLIP should feed positive').not.toBeNull()

      const grab = await comfyPage.canvasOps.canvasPosToClientPos(
        await comfyPage.page.evaluate((linkId) => {
          const link = window.app!.graph.getLink(linkId)!
          return [link._pos[0], link._pos[1]] satisfies [number, number]
        }, positiveLink!.id),
      )
      const [positiveSocket, positiveLabel] = await comfyPage.page.evaluate(
        ([nodeId, index]) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          const [x, y] = node.getInputPos(index)
          return [
            window.app!.canvasPosToClientPos([x, y]),
            window.app!.canvasPosToClientPos([x + 30, y]),
          ]
        },
        [samplerNode.id, positiveInput.index] as const,
      )

      await comfyMouse.move(grab)
      await comfyPage.page.keyboard.down('Shift')
      try {
        await comfyMouse.drag({ x: positiveLabel[0], y: positiveLabel[1] })

        await expect
          .poll(
            () =>
              comfyPage.page.evaluate(([x, y]) => {
                const pos = window.app!.canvas._highlight_pos
                if (!pos) return Infinity
                const [hx, hy] = window.app!.canvasPosToClientPos(pos)
                return Math.hypot(hx - x, hy - y)
              }, positiveSocket),
            {
              message:
                'the preview should snap to the hovered positive input, as the drop does',
            },
          )
          .toBeLessThan(3)

        await comfyMouse.drop()
      } finally {
        await comfyPage.page.keyboard.up('Shift').catch(() => {})
      }

      await expect
        .poll(() =>
          getInputLinkDetails(
            comfyPage.page,
            samplerNode.id,
            positiveInput.index,
          ),
        )
        .toMatchObject({ originId: clipNode.id, originSlot: 0 })
      await expect
        .poll(() =>
          getInputLinkDetails(
            comfyPage.page,
            samplerNode.id,
            negativeInput.index,
          ),
        )
        .toBeNull()
    })

    test('auto-pan drops the snap once the target node pans away from the pointer', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const clipNode =
        await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
      const samplerNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
      const positiveInput = await samplerNode.getInputByName('positive')
      await connectSlots(
        comfyPage.page,
        { nodeId: clipNode.id, index: 0 },
        { nodeId: samplerNode.id, index: positiveInput.index },
        () => comfyPage.nextFrame(),
      )
      const positiveLink = await getInputLinkDetails(
        comfyPage.page,
        samplerNode.id,
        positiveInput.index,
      )
      expect(positiveLink, 'CLIP should feed positive').not.toBeNull()
      const grab = await comfyPage.page.evaluate((linkId) => {
        const link = window.app!.graph.getLink(linkId)!
        return window.app!.canvasPosToClientPos([link._pos[0], link._pos[1]])
      }, positiveLink!.id)
      const { insidePoint, edgePoint } = await comfyPage.page.evaluate(() => {
        const rect = window.app!.canvas.canvas.getBoundingClientRect()
        const y = (rect.top + rect.bottom) / 2
        return {
          insidePoint: { x: rect.right - 100, y },
          edgePoint: { x: rect.right - 15, y },
        }
      })
      const highlightPos = () =>
        comfyPage.page.evaluate(() => window.app!.canvas._highlight_pos ?? null)

      await comfyMouse.move({ x: grab[0], y: grab[1] })
      await comfyPage.page.keyboard.down('Shift')
      try {
        await comfyMouse.drag({ x: grab[0] + 40, y: grab[1] + 20 })
        await comfyPage.page.evaluate(
          ({ nodeId, y }) => {
            const canvas = window.app!.canvas
            const node = window.app!.graph.getNodeById(nodeId)!
            const rect = canvas.canvas.getBoundingClientRect()
            const { scale } = canvas.ds
            canvas.ds.offset[0] =
              (rect.width + 200) / scale - (node.pos[0] + node.size[0])
            canvas.ds.offset[1] =
              (y - rect.top) / scale - (node.pos[1] + node.size[1] / 2)
            canvas.setDirty(true, true)
          },
          { nodeId: samplerNode.id, y: edgePoint.y },
        )
        await comfyMouse.move(insidePoint)
        await expect
          .poll(highlightPos, {
            message: 'the link should snap to KSampler under the pointer',
          })
          .not.toBeNull()

        await comfyMouse.move(edgePoint)
        await expect
          .poll(highlightPos, {
            message: 'auto-pan should clear the snap once KSampler moves away',
            timeout: 15000,
          })
          .toBeNull()
      } finally {
        await comfyMouse.drop().catch(() => {})
        await comfyPage.page.keyboard.up('Shift').catch(() => {})
      }
    })
  },
)

test.describe('Vue link drag panning', { tag: '@vue-nodes' }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('vueNodes/simple-triple')
    await fitToViewInstant(comfyPage)
  })

  test('spacebar pans during link drag', async ({ comfyPage }) => {
    const initialOffset = await comfyPage.canvasOps.getOffset()

    await test.step('Setup link drag', async () => {
      await comfyPage.searchBoxV2.addNode('Load Diffusion')
      const loadNode = await comfyPage.vueNodes.getFixtureByTitle('Load Diff')
      const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')

      await loadNode.getSlot('MODEL').hover()
      await comfyPage.page.mouse.down()
      await ksampler.getSlot('model').hover()
      expect(
        await comfyPage.canvasOps.getOffset(),
        'starting the link drag should not pan the canvas',
      ).toEqual(initialOffset)
    })

    await test.step('Holding space initiates a pan', async () => {
      await comfyPage.page.keyboard.down(' ')
      await comfyPage.page.mouse.move(100, 100)
      await comfyPage.page.keyboard.up(' ')
      await expect
        .poll(() => comfyPage.canvasOps.getOffset())
        .not.toEqual(initialOffset)
    })

    await test.step('Mouse remains over model after pan', async () => {
      await comfyPage.page.mouse.up()
      await expect
        .poll(() =>
          comfyPage.page.evaluate(() => {
            if (graph === undefined) return false
            return graph.nodes.at(-1)?.getOutputNodes(0)?.length === 1
          }),
        )
        .toBe(true)
    })
  })
})

test('Floating reroutes', { tag: '@vue-nodes' }, async ({ comfyPage }) => {
  await comfyPage.nodeOps.clearGraph()
  const previewNodePos = { position: { x: 800, y: 200 } }
  await comfyPage.searchBoxV2.addNode('Preview Image', previewNodePos)
  const previewNode =
    await comfyPage.vueNodes.getFixtureByTitle('Preview Image')

  await test.step('Create floating reroute', async () => {
    const reroutePos = { targetPosition: { x: 700, y: 400 } }
    await previewNode
      .getSlot('images')
      .first()
      .dragTo(comfyPage.canvas, reroutePos)
    await comfyPage.contextMenu.clickMenuEntry('Add Reroute')
    await comfyPage.searchBoxV2.addNode('Load Image')
  })

  await test.step('Connect node on top of floating link', async () => {
    const loadNode = await comfyPage.vueNodes.getFixtureByTitle('Load Image')
    await loadNode
      .getSlot('IMAGE')
      .first()
      .dragTo(previewNode.getSlot('images').first())
  })

  await test.step('Create node from floating reroute', async () => {
    await comfyPage.canvas.dragTo(comfyPage.canvas, {
      sourcePosition: { x: 680, y: 400 },
      targetPosition: { x: 500, y: 500 },
    })
    await comfyPage.contextMenu.clickMenuEntry('LoadImage')
  })

  await expect
    .poll(
      () =>
        comfyPage.page.evaluate(() => {
          if (!graph || graph.links.size !== 1) return 'invalid link count'
          if (graph.reroutes.size !== 1) return 'invalid reroutes count'

          const linkId = graph.nodes.find((n) => n.title === 'Preview Image')
            ?.inputs[0].link
          if (!linkId) return 'failed to resolve link id'

          const rerouteId = graph.getLink(linkId)?.parentId
          if (!rerouteId) return 'failed to resolve reroute id'

          return !graph.reroutes.has(rerouteId) && 'reroute does not exist'
        }),
      'old link is disconnected, reroute is part of new connection',
    )
    .toBe(false)
})

test(
  'Extends a floating reroute chain',
  { tag: '@vue-nodes' },
  async ({ comfyPage, comfyMouse }) => {
    await comfyPage.nodeOps.clearGraph()

    const sourceNode = await test.step('Add an Int node', async () => {
      await comfyPage.searchBoxV2.addNode('Int', {
        position: { x: 800, y: 200 },
      })
      return comfyPage.nodeOps.getNodeRefByTitle('Int')
    })

    const firstReroute =
      await test.step('Create a floating reroute from the Int output', async () => {
        const primitiveNode = await comfyPage.vueNodes.getFixtureByTitle('Int')
        await primitiveNode
          .getSlot('INT')
          .first()
          .dragTo(comfyPage.canvas, {
            targetPosition: { x: 700, y: 400 },
          })
        await comfyPage.contextMenu.clickMenuEntry('Add Reroute')

        return comfyPage.page.evaluate(() => {
          const reroute = [...window.app!.graph.reroutes.values()][0]
          const [x, y] = window.app!.canvasPosToClientPos([
            reroute.pos[0] + window.LiteGraph!.Reroute.slotOffset,
            reroute.pos[1],
          ])
          return { id: reroute.id, position: { x, y } }
        })
      })

    await test.step('Extend the reroute while keeping the chain connected', async () => {
      const reroutePosition = firstReroute.position
      await comfyMouse.move(reroutePosition)
      await comfyPage.canvasOps.dragAndDrop(reroutePosition, {
        x: reroutePosition.x - 120,
        y: reroutePosition.y + 80,
      })
      await comfyPage.contextMenu.clickMenuEntry('Add Reroute')

      await expect
        .poll(() =>
          comfyPage.page.evaluate(() => {
            const graph = window.app!.graph
            const reroutes = [...graph.reroutes.values()]
            const tip = reroutes.find((reroute) => reroute.floating)
            const link = [...graph.floatingLinks.values()][0]
            return {
              rerouteCount: reroutes.length,
              floatingLinkCount: graph.floatingLinks.size,
              regularLinkCount: graph.links.size,
              linkEndsAtTip: link.parentId === tip?.id,
              tipParentId: tip?.parentId,
              originId: link.origin_id,
              originSlot: link.origin_slot,
              targetId: link.target_id,
              targetSlot: link.target_slot,
              chainMembership: reroutes.every((reroute) =>
                reroute.floatingLinkIds.has(link.id),
              ),
            }
          }),
        )
        .toEqual({
          rerouteCount: 2,
          floatingLinkCount: 1,
          regularLinkCount: 0,
          linkEndsAtTip: true,
          tipParentId: firstReroute.id,
          originId: sourceNode.id,
          originSlot: 0,
          targetId: UNASSIGNED_NODE_ID,
          targetSlot: -1,
          chainMembership: true,
        })
    })
  },
)
