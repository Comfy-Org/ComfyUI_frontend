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

export class LinkVisibilityHelper {
  public readonly nameField: Locator

  constructor(private readonly comfyPage: ComfyPage) {
    this.nameField = comfyPage.page
      .getByTestId('output-name-field')
      .getByRole('textbox')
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

  async openNameFieldAtOutputBadgeRow(
    nodeId: NodeId,
    slot: number,
    row: number
  ): Promise<void> {
    const [x, y] = await this.outputBadgeRowClientPoint(nodeId, slot, row)
    await this.comfyPage.page.mouse.dblclick(x, y, { delay: 5 })
    await this.nameField.waitFor({ state: 'visible' })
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

  async openLinkNameField(): Promise<void> {
    const [x, y] = await this.graphPointToClient(await this.firstBadgeCenter())
    await this.comfyPage.page.mouse.dblclick(x, y, { delay: 5 })
    await this.nameField.waitFor({ state: 'visible' })
  }

  private async clickMenuAction(point: Point, action: string): Promise<void> {
    await this.clickClientMenuAction(
      await this.graphPointToClient(point),
      action
    )
  }

  async clickClientMenuAction([x, y]: Point, action: string): Promise<void> {
    await this.comfyPage.page.mouse.click(x, y, { button: 'right' })
    await this.comfyPage.contextMenu.litegraphContextMenu.waitFor({
      state: 'visible'
    })
    await this.comfyPage.contextMenu.clickLitegraphMenuItem(action)
    await this.comfyPage.contextMenu.waitForHidden()
    await this.parkPointer()
  }

  async graphPointToClient(point: Point): Promise<Point> {
    return this.comfyPage.page.evaluate(
      (point) => window.app!.canvasPosToClientPos(point),
      point
    )
  }

  async outputBadgeRowClientPoint(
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
