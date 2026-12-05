import { expect } from '@playwright/test'
import { escapeRegExp } from 'es-toolkit'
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
import { networkIsolationFixture as test } from '@e2e/fixtures/networkIsolationFixture'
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
    if (test.info().tags.includes('@vue-nodes')) {
      await new VueNodeFixture(
        this.comfyPage.vueNodes.getNodeLocator(String(nodeId))
      )
        .getSlot(slotName)
        .click({ button: 'right' })
      await this.comfyPage.contextMenu.ariaMenu.first().waitFor()
      return
    }
    const [x, y] = await this.comfyPage.page.evaluate(
      ([nodeId, isInput, slotName]) => {
        const node = window.app!.graph.getNodeById(nodeId)
        const slots = isInput ? node?.inputs : node?.outputs
        const slot = slots?.findIndex(({ name }) => name === slotName) ?? -1
        if (!node || slot < 0)
          throw new Error(`Slot ${nodeId}:${slotName} was not found`)
        return window.app!.canvasPosToClientPos(
          node.getConnectionPos(isInput, slot)
        )
      },
      [nodeId, direction === 'input', slotName] as const
    )
    await this.comfyPage.page.mouse.click(x, y, { button: 'right' })
    await this.comfyPage.contextMenu.litegraphContextMenu.waitFor({
      state: 'visible'
    })
  }

  menuItem(name: string): Locator {
    return this.comfyPage.page.getByRole('menuitem', {
      name: new RegExp(`^${escapeRegExp(name)}( >)?$`)
    })
  }

  innermostMenuItems(): Locator {
    return this.comfyPage.page
      .locator('.litecontextmenu, [role="menu"]')
      .last()
      .getByRole('menuitem')
  }

  async chooseMenuPath(...names: string[]): Promise<void> {
    for (const name of names) await this.menuItem(name).click()
    await this.comfyPage.contextMenu.waitForHidden()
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
    await this.shiftDrag(
      await this.outputSlotClientPoint(from.nodeId, from.slotName),
      await this.outputSlotClientPoint(to.nodeId, to.slotName)
    )
  }

  async shiftDragOutputBadge(
    from: { nodeId: NodeId; slot: number },
    to: { nodeId: NodeId; slotName: string }
  ): Promise<void> {
    await this.shiftDrag(
      await this.outputBadgeRowClientPoint(from.nodeId, from.slot, 0),
      await this.outputSlotClientPoint(to.nodeId, to.slotName)
    )
  }

  private async shiftDrag(from: Point, to: Point): Promise<void> {
    const { keyboard, mouse } = this.comfyPage.page
    await mouse.move(...from)
    await keyboard.down('Shift')
    await mouse.down()
    await mouse.move(...to, { steps: 10 })
    await mouse.up()
    await keyboard.up('Shift')
    await this.parkPointer()
  }

  private async outputSlotClientPoint(
    nodeId: NodeId,
    slotName: string
  ): Promise<Point> {
    if (test.info().tags.includes('@vue-nodes')) {
      const box = await new VueNodeFixture(
        this.comfyPage.vueNodes.getNodeLocator(String(nodeId))
      )
        .getSlot(slotName)
        .getByTestId('slot-dot')
        .boundingBox()
      if (!box) throw new Error(`Slot ${nodeId}:${slotName} is not visible`)
      return [box.x + box.width / 2, box.y + box.height / 2]
    }
    return this.comfyPage.page.evaluate(
      ([nodeId, slotName]) => {
        const node = window.app!.graph.getNodeById(nodeId)
        const slot =
          node?.outputs.findIndex(({ name }) => name === slotName) ?? -1
        if (!node || slot < 0)
          throw new Error(`Output ${nodeId}:${slotName} was not found`)
        return window.app!.canvasPosToClientPos(node.getOutputPos(slot))
      },
      [nodeId, slotName] as const
    )
  }

  async showLinksAtOutputBadge(nodeId: NodeId, slot: number): Promise<void> {
    const [x, y] = await this.outputBadgeRowClientPoint(nodeId, slot, 0)
    await this.comfyPage.page.mouse.click(x, y, { button: 'right' })
    await this.comfyPage.contextMenu.litegraphContextMenu.waitFor({
      state: 'visible'
    })
    await this.comfyPage.contextMenu.clickLitegraphMenuItem('Show Link')
    await this.comfyPage.contextMenu.waitForHidden()
    await this.parkPointer()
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
    const [x, y] = await this.graphPointToClient(point)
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
