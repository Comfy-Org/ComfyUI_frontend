import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { LinkVisibilityHelper } from '@e2e/fixtures/helpers/LinkVisibilityHelper'
import type { Position } from '@e2e/fixtures/types'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

export class NamedOutputHelper {
  constructor(
    private readonly comfyPage: ComfyPage,
    private readonly links: LinkVisibilityHelper,
  ) {}

  async openSlotMenu(
    nodeId: NodeId,
    direction: 'input' | 'output',
    slotName: string,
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
    slotName: string,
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
    value: string,
  ): Promise<void> {
    await this.openSlotMenu(nodeId, 'output', slotName)
    await this.chooseMenuPath('Name Output')
    await this.links.nameField.fill(value)
    await this.links.nameField.press('Enter')
    await expect(this.links.nameField).toBeHidden()
  }

  /** Shows an output's hidden links through the slot action bar in Nodes 2.0, else each listed badge row's menu, and returns the undo steps taken. */
  async showOutputLinks(
    nodeId: NodeId,
    slotName: string,
    badgeRows: number[] = [0],
  ): Promise<number> {
    if (!this.comfyPage.isVueNodes) {
      const slot = await this.comfyPage.page.evaluate(
        ([nodeId, slotName]) =>
          window
            .app!.graph.getNodeById(nodeId)
            ?.outputs.findIndex(({ name }) => name === slotName) ?? -1,
        [nodeId, slotName] as const,
      )
      for (const row of badgeRows)
        await this.showLinksAtOutputBadge(nodeId, slot, row)
      return badgeRows.length
    }
    await this.clickSlot(nodeId, 'output', slotName)
    await this.comfyPage.selectionToolbox
      .getByRole('button', { name: 'Show Links' })
      .click()
    await this.links.parkPointer()
    return 1
  }

  async shiftDragOutputSlot(
    from: { nodeId: NodeId; slotName: string },
    to: { nodeId: NodeId; slotName: string },
  ): Promise<void> {
    if (this.comfyPage.isVueNodes) {
      const { keyboard } = this.comfyPage.page
      await keyboard.down('Shift')
      await this.vueSlotDot(from.nodeId, 'output', from.slotName).dragTo(
        this.vueSlotDot(to.nodeId, 'output', to.slotName),
      )
      await keyboard.up('Shift')
    } else {
      await this.comfyPage.canvasOps.shiftDrag(
        await this.slotClientPoint(from.nodeId, 'output', from.slotName),
        await this.slotClientPoint(to.nodeId, 'output', to.slotName),
      )
    }
    await this.links.parkPointer()
  }

  async shiftDragOutputBadge(
    from: { nodeId: NodeId; slot: number },
    to: { nodeId: NodeId; slot: string | number },
  ): Promise<void> {
    const [x, y] = await this.links.outputBadgeRowClientPoint(
      from.nodeId,
      from.slot,
      0,
    )
    if (this.comfyPage.isVueNodes) {
      const { keyboard, mouse } = this.comfyPage.page
      await mouse.move(x, y)
      await keyboard.down('Shift')
      await mouse.down()
      await this.vueSlotDot(to.nodeId, 'output', to.slot).hover()
      await mouse.up()
      await keyboard.up('Shift')
    } else {
      await this.comfyPage.canvasOps.shiftDrag(
        { x, y },
        await this.slotClientPoint(to.nodeId, 'output', to.slot),
      )
    }
    await this.links.parkPointer()
  }

  private vueSlot(nodeId: NodeId, slotName: string): Locator {
    return new VueNodeFixture(
      this.comfyPage.vueNodes.getNodeLocator(String(nodeId)),
    ).getSlot(slotName)
  }

  private vueSlotDot(
    nodeId: NodeId,
    direction: 'input' | 'output',
    slot: string | number,
  ): Locator {
    const { page } = this.comfyPage
    return typeof slot === 'number'
      ? page.getByTestId('slot-connection-dot').filter({
          has: page.locator(
            `[data-slot-key="${nodeId}-${direction === 'input' ? 'in' : 'out'}-${slot}"]`,
          ),
        })
      : this.vueSlot(nodeId, slot)
  }

  private async slotClientPoint(
    nodeId: NodeId,
    direction: 'input' | 'output',
    slot: string | number,
  ): Promise<Position> {
    const node = await this.comfyPage.nodeOps.getNodeRefById(nodeId)
    if (typeof slot === 'string')
      return direction === 'input'
        ? (await node.getInputByName(slot)).getPosition()
        : (await node.getOutputByName(slot)).getPosition()
    return direction === 'input'
      ? (await node.getInput(slot)).getPosition()
      : (await node.getOutput(slot)).getPosition()
  }

  async showLinksAtOutputBadge(
    nodeId: NodeId,
    slot: number,
    row = 0,
  ): Promise<void> {
    await this.links.clickClientMenuAction(
      await this.links.outputBadgeRowClientPoint(nodeId, slot, row),
      'Show Link',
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
            originSlot: link.origin_slot,
          }
        )
      },
      [nodeId, inputName] as const,
    )
    if (!link) return undefined
    const workflow = await this.comfyPage.workflow.getExportedWorkflow()
    return {
      originId: link.originId,
      originSlot: link.originSlot,
      presentation: workflow.extra?.linkPresentation?.[link.id],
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
        node.pos[1] + node.size[1] / 2,
      ])
      const { clientWidth, clientHeight } = canvas.canvas
      return (
        Math.abs(x / clientWidth - 0.5) < 0.2 &&
        Math.abs(y / clientHeight - 0.5) < 0.2
      )
    }, nodeId)
  }

  async getSlotLabel(
    nodeId: NodeId,
    direction: 'input' | 'output',
    slot: number,
  ): Promise<string | undefined> {
    return this.comfyPage.page.evaluate(
      ([nodeId, direction, slot]) => {
        const node = window.app!.graph.getNodeById(nodeId)
        return (direction === 'input' ? node?.inputs : node?.outputs)?.[slot]
          ?.label
      },
      [nodeId, direction, slot] as const,
    )
  }

  async getOutputNames(nodeId: NodeId): Promise<unknown> {
    const workflow = await this.comfyPage.workflow.getExportedWorkflow()
    return workflow.nodes.find((node) => String(node.id) === String(nodeId))
      ?.properties.outputNames
  }

  async duplicateNode(nodeId: NodeId, at: Point): Promise<void> {
    const { comfyPage } = this
    if (comfyPage.isVueNodes)
      await comfyPage.vueNodes.selectNode(String(nodeId))
    else await (await comfyPage.nodeOps.getNodeRefById(nodeId)).click('title')
    await comfyPage.clipboard.copy()
    const [x, y] = await this.links.graphPointToClient(at)
    await comfyPage.page.mouse.move(x, y)
    await comfyPage.clipboard.paste()
    await comfyPage.nextFrame()
  }
}
