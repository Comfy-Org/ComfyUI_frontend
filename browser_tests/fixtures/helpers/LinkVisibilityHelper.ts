import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import {
  BADGE_GAP,
  BADGE_ROW_PITCH
} from '@/lib/litegraph/src/canvas/linkBadges'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { DefaultGraphPositions } from '@e2e/fixtures/constants/defaultGraphPositions'
import type { Position } from '@e2e/fixtures/types'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

export class LinkVisibilityHelper {
  public readonly promptInput: Locator
  private readonly nameInput: Locator

  constructor(private readonly comfyPage: ComfyPage) {
    this.promptInput = comfyPage.page
      .locator('.graphdialog')
      .getByRole('textbox')
    this.nameInput = this.promptInput.or(
      comfyPage.page.getByRole('dialog').getByRole('textbox')
    )
  }

  async hideFirstLink(): Promise<void> {
    const handle = await this.comfyPage.page.waitForFunction(() => {
      const link = window.app!.graph.links.values().next().value
      if (!link?.path) return null
      const pos = link._pos
      return [pos[0], pos[1]] satisfies Point
    })
    const point = await handle.jsonValue()
    if (!point) throw new Error('Rendered link midpoint was not found')
    await this.clickMenuAction(point, 'Hide Link')
  }

  async hideRerouteSegment(rerouteId: RerouteId): Promise<void> {
    const handle = await this.comfyPage.page.waitForFunction((id) => {
      const reroute = window.app!.graph.getReroute(id)
      if (!reroute?.path) return null
      return [reroute._pos[0], reroute._pos[1]] satisfies Point
    }, rerouteId)
    const point = await handle.jsonValue()
    if (!point) throw new Error('Rendered reroute segment was not found')
    await this.clickMenuAction(point, 'Hide Link')
  }

  async hideLinkBetween(options: {
    sourceTitle: string
    outputName: string
    targetTitle: string
    inputName: string
  }): Promise<void> {
    const handle = await this.comfyPage.page.waitForFunction(
      ({ sourceTitle, outputName, targetTitle, inputName }) => {
        const graph = window.app?.graph
        if (!graph) return null
        const source = graph.nodes.find((node) => node.title === sourceTitle)
        const target = graph.nodes.find((node) => node.title === targetTitle)
        if (!source || !target) return null
        const outputIndex = source.outputs.findIndex(
          (slot) => slot.name === outputName
        )
        const inputIndex = target.inputs.findIndex(
          (slot) => slot.name === inputName
        )
        const link = [...graph.links.values()].find(
          (candidate) =>
            candidate.origin_id === source.id &&
            candidate.origin_slot === outputIndex &&
            candidate.target_id === target.id &&
            candidate.target_slot === inputIndex
        )
        if (!link?.path) return null
        const pos = link._pos
        return [pos[0], pos[1]] satisfies Point
      },
      options
    )
    const point = await handle.jsonValue()
    if (!point) throw new Error('Rendered link midpoint was not found')
    await this.clickMenuAction(point, 'Hide Link')
  }

  async hideLinksFromOutput(nodeId: NodeId, slot: number): Promise<void> {
    const linkIds = await this.comfyPage.page.evaluate(
      ([nodeId, slot]) =>
        window.app!.graph.getNodeById(nodeId)?.outputs[slot]?.links ?? [],
      [nodeId, slot] as const
    )
    for (const linkId of linkIds) {
      const handle = await this.comfyPage.page.waitForFunction((id) => {
        const link = window.app!.graph.getLink(id)
        if (!link?.path) return null
        return [link._pos[0], link._pos[1]] satisfies Point
      }, linkId)
      const point = await handle.jsonValue()
      if (!point) throw new Error(`Rendered link ${linkId} was not found`)
      await this.clickMenuAction(point, 'Hide Link')
    }
  }

  async openSlotMenu(
    nodeId: NodeId,
    direction: 'input' | 'output',
    slotName: string
  ): Promise<void> {
    const { contextMenu, page } = this.comfyPage
    if (this.comfyPage.isVueNodes) {
      await this.vueSlot(nodeId, slotName).click({ button: 'right' })
      await contextMenu.ariaMenu.first().waitFor()
      return
    }
    const { x, y } = await this.slotClientPoint(nodeId, direction, slotName)
    await page.mouse.click(x, y, { button: 'right' })
    await contextMenu.litegraphContextMenu.waitFor({ state: 'visible' })
  }

  async clickSlot(
    nodeId: NodeId,
    direction: 'input' | 'output',
    slotName: string
  ): Promise<void> {
    if (this.comfyPage.isVueNodes) {
      await this.vueSlotDot(nodeId, direction, slotName).click()
      return
    }
    const { x, y } = await this.slotClientPoint(nodeId, direction, slotName)
    await this.comfyPage.page.mouse.click(x, y)
  }

  innermostMenuItems(): Locator {
    return this.comfyPage.page
      .locator('.litecontextmenu, [role="menu"]')
      .last()
      .getByRole('menuitem')
  }

  async chooseMenuPath(...names: string[]): Promise<void> {
    const { contextMenu } = this.comfyPage
    for (const name of names) await contextMenu.menuItem(name).click()
    await contextMenu.waitForHidden()
  }

  async nameOutput(
    nodeId: NodeId,
    slotName: string,
    value: string
  ): Promise<void> {
    await this.openSlotMenu(nodeId, 'output', slotName)
    await this.chooseMenuPath('Name Output')
    await this.nameInput.fill(value)
    await this.nameInput.press('Enter')
    await expect(this.nameInput).toBeHidden()
  }

  async shiftDragOutputSlot(
    from: { nodeId: NodeId; slotName: string },
    to: { nodeId: NodeId; slotName: string }
  ): Promise<void> {
    if (this.comfyPage.isVueNodes) {
      const { keyboard } = this.comfyPage.page
      await keyboard.down('Shift')
      await this.vueSlotDot(from.nodeId, 'output', from.slotName).dragTo(
        this.vueSlotDot(to.nodeId, 'output', to.slotName)
      )
      await keyboard.up('Shift')
    } else {
      await this.comfyPage.canvasOps.shiftDrag(
        await this.slotClientPoint(from.nodeId, 'output', from.slotName),
        await this.slotClientPoint(to.nodeId, 'output', to.slotName)
      )
    }
    await this.parkPointer()
  }

  async shiftDragOutputBadge(
    from: { nodeId: NodeId; slot: number },
    to: { nodeId: NodeId; slot: string | number }
  ): Promise<void> {
    const [x, y] = await this.outputBadgeRowClientPoint(
      from.nodeId,
      from.slot,
      0
    )
    await this.comfyPage.canvasOps.shiftDrag(
      { x, y },
      await this.slotClientPoint(to.nodeId, 'output', to.slot)
    )
    await this.parkPointer()
  }

  private vueSlot(nodeId: NodeId, slotName: string): Locator {
    return new VueNodeFixture(
      this.comfyPage.vueNodes.getNodeLocator(String(nodeId))
    ).getSlot(slotName)
  }

  private vueSlotDot(
    nodeId: NodeId,
    direction: 'input' | 'output',
    slot: string | number
  ): Locator {
    return typeof slot === 'number'
      ? this.comfyPage.page.locator(
          `[data-slot-key="${nodeId}-${direction === 'input' ? 'in' : 'out'}-${slot}"]`
        )
      : this.vueSlot(nodeId, slot)
  }

  private async slotClientPoint(
    nodeId: NodeId,
    direction: 'input' | 'output',
    slot: string | number
  ): Promise<Position> {
    if (this.comfyPage.isVueNodes) {
      const box = await this.vueSlotDot(nodeId, direction, slot).boundingBox()
      if (!box) throw new Error(`Slot ${nodeId}:${slot} is not visible`)
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    const [x, y] = await this.comfyPage.page.evaluate(
      ([nodeId, isInput, slotOrName]) => {
        const node = window.app!.graph.getNodeById(nodeId)
        const slots = isInput ? node?.inputs : node?.outputs
        const slot =
          typeof slotOrName === 'number'
            ? slotOrName
            : (slots?.findIndex(({ name }) => name === slotOrName) ?? -1)
        if (!node || !slots?.[slot])
          throw new Error(`Slot ${nodeId}:${slotOrName} was not found`)
        return window.app!.canvasPosToClientPos(
          node.getConnectionPos(isInput, slot)
        )
      },
      [nodeId, direction === 'input', slot] as const
    )
    return { x, y }
  }

  async showLinksAtOutputBadge(
    nodeId: NodeId,
    slot: number,
    row = 0
  ): Promise<void> {
    await this.clickClientMenuAction(
      await this.outputBadgeRowClientPoint(nodeId, slot, row),
      'Show Link'
    )
  }

  async getLinkInto(nodeId: NodeId, inputName: string) {
    const link = await this.comfyPage.page.evaluate(
      ([nodeId, inputName]) => {
        const graph = window.app!.graph
        const linkId = graph
          .getNodeById(nodeId)
          ?.inputs.find(({ name }) => name === inputName)?.link
        const link = linkId == null ? undefined : graph.getLink(linkId)
        return (
          link && {
            id: String(link.id),
            originId: String(link.origin_id),
            originSlot: link.origin_slot
          }
        )
      },
      [nodeId, inputName] as const
    )
    if (!link) return undefined
    const workflow = await this.comfyPage.workflow.getExportedWorkflow()
    return {
      originId: link.originId,
      originSlot: link.originSlot,
      presentation: workflow.extra?.linkPresentation?.[link.id]
    }
  }

  async keepingCamera(action: () => Promise<void>): Promise<void> {
    const { page } = this.comfyPage
    const camera = await page.evaluate(() => {
      const { scale, offset } = window.app!.canvas.ds
      return { scale, offset: [offset[0], offset[1]] as const }
    })
    await action()
    await page.evaluate(({ scale, offset }) => {
      const canvas = window.app!.canvas
      canvas.ds.stopAnimation()
      canvas.ds.scale = scale
      canvas.ds.offset[0] = offset[0]
      canvas.ds.offset[1] = offset[1]
      canvas.setDirty(true, true)
    }, camera)
    await this.comfyPage.nextFrame()
  }

  async isNodeCenteredInView(nodeId: NodeId): Promise<boolean> {
    return this.comfyPage.page.evaluate(async (nodeId) => {
      const canvas = window.app!.canvas
      const node = canvas.graph?.getNodeById(nodeId)
      if (!node) return false
      const camera = () =>
        [canvas.ds.scale, canvas.ds.offset[0], canvas.ds.offset[1]].join()
      const before = camera()
      for (let frame = 0; frame < 2; frame++)
        await new Promise(requestAnimationFrame)
      if (camera() !== before) return false
      const [x, y] = canvas.ds.convertOffsetToCanvas([
        node.pos[0] + node.size[0] / 2,
        node.pos[1] + node.size[1] / 2
      ])
      const { clientWidth, clientHeight } = canvas.canvas
      return (
        Math.abs(x / clientWidth - 0.5) < 0.2 &&
        Math.abs(y / clientHeight - 0.5) < 0.2
      )
    }, nodeId)
  }

  async getOutputNames(nodeId: NodeId): Promise<unknown> {
    const workflow = await this.comfyPage.workflow.getExportedWorkflow()
    return workflow.nodes.find((node) => String(node.id) === String(nodeId))
      ?.properties.outputNames
  }

  async expandOutputBadgeStack(
    nodeId: NodeId,
    slot: number,
    row: number
  ): Promise<void> {
    const [x, y] = await this.outputBadgeRowClientPoint(nodeId, slot, row)
    await this.comfyPage.page.mouse.click(x, y)
    await this.comfyPage.page.clock.runFor(300)
    await this.comfyPage.nextFrame()
  }

  async hoverOutputBadgeRow(
    nodeId: NodeId,
    slot: number,
    row: number
  ): Promise<void> {
    const [x, y] = await this.outputBadgeRowClientPoint(nodeId, slot, row)
    await this.comfyPage.page.mouse.move(x, y)
    await this.comfyPage.nextFrame()
  }

  async openRenamePromptAtOutputBadgeRow(
    nodeId: NodeId,
    slot: number,
    row: number
  ): Promise<void> {
    const [x, y] = await this.outputBadgeRowClientPoint(nodeId, slot, row)
    await this.comfyPage.page.mouse.dblclick(x, y, { delay: 5 })
    await this.promptInput.waitFor({ state: 'visible' })
  }

  async duplicateNode(nodeId: NodeId, at: Point): Promise<void> {
    const { comfyPage } = this
    if (comfyPage.isVueNodes)
      await comfyPage.vueNodes.selectNode(String(nodeId))
    else await (await comfyPage.nodeOps.getNodeRefById(nodeId)).click('title')
    await comfyPage.clipboard.copy()
    const [x, y] = await this.graphPointToClient(at)
    await comfyPage.page.mouse.move(x, y)
    await comfyPage.clipboard.paste()
    await comfyPage.nextFrame()
  }

  async parkPointer(): Promise<void> {
    await this.comfyPage.canvas.hover({
      position: DefaultGraphPositions.emptySpaceClick
    })
    await this.comfyPage.nextFrame()
  }

  async hoverFirstHiddenLink(): Promise<void> {
    const [x, y] = await this.graphPointToClient(await this.firstBadgeCenter())
    await this.comfyPage.page.mouse.move(x, y)
    await this.comfyPage.nextFrame()
  }

  async showFirstHiddenLink(): Promise<void> {
    await this.clickMenuAction(await this.firstBadgeCenter(), 'Show Link')
  }

  async openRenamePrompt(): Promise<void> {
    const [x, y] = await this.graphPointToClient(await this.firstBadgeCenter())
    await this.comfyPage.page.mouse.dblclick(x, y, { delay: 5 })
    await this.promptInput.waitFor({ state: 'visible' })
  }

  private async clickMenuAction(point: Point, action: string): Promise<void> {
    await this.clickClientMenuAction(
      await this.graphPointToClient(point),
      action
    )
  }

  private async clickClientMenuAction(
    [x, y]: Point,
    action: string
  ): Promise<void> {
    await this.comfyPage.page.mouse.click(x, y, { button: 'right' })
    await this.comfyPage.contextMenu.litegraphContextMenu.waitFor({
      state: 'visible'
    })
    await this.comfyPage.contextMenu.clickLitegraphMenuItem(action)
    await this.comfyPage.contextMenu.waitForHidden()
    await this.parkPointer()
  }

  private async graphPointToClient(point: Point): Promise<Point> {
    return this.comfyPage.page.evaluate(
      (point) => window.app!.canvasPosToClientPos(point),
      point
    )
  }

  private async outputBadgeRowClientPoint(
    nodeId: NodeId,
    slot: number,
    row: number
  ): Promise<Point> {
    const socket = await this.comfyPage.page.evaluate(
      ([nodeId, slot]) =>
        window.app!.graph.getNodeById(nodeId)?.getOutputPos(slot) ?? null,
      [nodeId, slot] as const
    )
    if (!socket) throw new Error(`Output ${nodeId}:${slot} was not found`)
    return this.graphPointToClient([
      socket[0] + BADGE_GAP + 4,
      socket[1] + row * BADGE_ROW_PITCH
    ])
  }

  private async firstBadgeCenter(): Promise<Point> {
    const handle = await this.comfyPage.page.waitForFunction((gap) => {
      const link = window.app!.graph.links.values().next().value
      if (!link) return null
      const origin = window.app!.graph.getNodeById(link.origin_id)
      const socket = origin?.getOutputPos(link.origin_slot)
      return socket ? ([socket[0] + gap + 4, socket[1]] satisfies Point) : null
    }, BADGE_GAP)
    const point = await handle.jsonValue()
    if (!point) throw new Error('Hidden link badge was not found')
    return point
  }
}
