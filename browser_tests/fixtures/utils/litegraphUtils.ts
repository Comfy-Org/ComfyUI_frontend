import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import type { Rect } from '@comfyorg/shared-frontend-utils/geometry'
import type { SerialisableLLink } from '@comfyorg/graph-model/serialisation'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import type { CanvasHelper } from '@e2e/fixtures/helpers/CanvasHelper'
import type { ClipboardHelper } from '@e2e/fixtures/helpers/ClipboardHelper'
import type { ContextMenu } from '@e2e/fixtures/components/ContextMenu'
import type { KeyboardHelper } from '@e2e/fixtures/helpers/KeyboardHelper'
import type { Position, Size } from '@e2e/fixtures/types'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

type ComfyPageHost = ComfyPageCore & {
  readonly canvasOps: CanvasHelper
  readonly nodeOps: {
    getNodeRefsByTitle(title: string): Promise<NodeReference[]>
    fillLegacyWidgetDialog(value: string): Promise<void>
    getNodeRefById(id: string): Promise<NodeReference>
  }
  readonly contextMenu: ContextMenu
  readonly clipboard: ClipboardHelper
  readonly keyboard: KeyboardHelper
  readonly vueNodes: {
    getNodeLocator(nodeId: string): Locator
    selectNode(nodeId: string): Promise<void>
  }
  readonly isVueNodes: boolean
}

export const getMiddlePoint = (pos1: Position, pos2: Position) => {
  return {
    x: (pos1.x + pos2.x) / 2,
    y: (pos1.y + pos2.y) / 2,
  }
}

export class SubgraphSlotReference {
  constructor(
    readonly type: 'input' | 'output',
    readonly slotName: string,
    readonly comfyPage: ComfyPageHost,
  ) {}

  async getPosition(): Promise<Position> {
    const pos: [number, number] = await this.comfyPage.page.evaluate(
      ([type, slotName]) => {
        const currentGraph = window.app!.canvas.graph!

        // Check if we're in a subgraph (subgraphs have inputNode property)
        if (!('inputNode' in currentGraph)) {
          throw new Error(
            'Not in a subgraph - this method only works inside subgraphs',
          )
        }

        const slots =
          type === 'input' ? currentGraph.inputs : currentGraph.outputs
        if (slots.length === 0) {
          throw new Error(`No ${type} slots found in subgraph`)
        }

        // Find the specific slot or use the first one if no name specified
        const slot = slotName
          ? slots.find((s) => s.name === slotName)
          : slots[0]

        if (!slot) {
          throw new Error(`${type} slot '${slotName}' not found`)
        }

        return window.app!.canvasPosToClientPos([slot.pos[0], slot.pos[1]])
      },
      [this.type, this.slotName] as const,
    )

    return {
      x: pos[0],
      y: pos[1],
    }
  }

  async getOpenSlotPosition(): Promise<Position> {
    const pos: [number, number] = await this.comfyPage.page.evaluate(
      ([type]) => {
        const currentGraph = window.app!.canvas.graph!

        // Check if we're in a subgraph (subgraphs have inputNode property)
        if (!('inputNode' in currentGraph)) {
          throw new Error(
            'Not in a subgraph - this method only works inside subgraphs',
          )
        }

        const node =
          type === 'input' ? currentGraph.inputNode : currentGraph.outputNode

        return window.app!.canvasPosToClientPos([
          node.emptySlot.pos[0],
          node.emptySlot.pos[1],
        ])
      },
      [this.type] as const,
    )

    return {
      x: pos[0],
      y: pos[1],
    }
  }
}

class NodeSlotReference {
  constructor(
    readonly type: 'input' | 'output',
    readonly index: number,
    readonly node: NodeReference,
  ) {}
  async getPosition() {
    const pos: [number, number] = await this.node.comfyPage.page.evaluate(
      ([type, id, index]) => {
        // Use canvas.graph to get the current graph (works in both main graph and subgraphs)
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found.`)

        const rawPos = node.getConnectionPos(type === 'input', index)
        // page.mouse needs page coords. canvasPosToClientPos applies the
        // canvas transform AND the canvas element's client offset, so it
        // survives pack JS injecting chrome above the canvas (e.g. rgthree's
        // progress bar shifting it off (0,0)).
        return window.app!.canvasPosToClientPos([rawPos[0], rawPos[1]])
      },
      [this.type, this.node.id, this.index] as const,
    )
    return {
      x: pos[0],
      y: pos[1],
    }
  }
  async getLinkCount() {
    return await this.node.comfyPage.page.evaluate(
      ([type, id, index]) => {
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found.`)
        if (type === 'input') {
          return node.inputs[index].link == null ? 0 : 1
        }
        return node.outputs[index].links?.length ?? 0
      },
      [this.type, this.node.id, this.index] as const,
    )
  }
  async expectLinkCount(expected: number, message?: string): Promise<void> {
    await expect.poll(() => this.getLinkCount(), message).toBe(expected)
  }
  async removeLinks() {
    await this.node.comfyPage.page.evaluate(
      ([type, id, index]) => {
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found.`)
        if (type === 'input') {
          node.disconnectInput(index)
        } else {
          node.disconnectOutput(index)
        }
      },
      [this.type, this.node.id, this.index] as const,
    )
  }

  async getLink(): Promise<SerialisableLLink | null> {
    return await this.node.comfyPage.page.evaluate(
      ([type, id, index]) => {
        const graph = window.app!.canvas.graph!
        const node = graph.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found.`)
        const linkId =
          type === 'input'
            ? node.inputs[index].link
            : (node.outputs[index].links ?? [])[0]
        if (linkId == null) return null
        const link =
          graph.links instanceof Map
            ? graph.links.get(linkId)
            : graph.links[linkId]
        if (!link) return null
        return {
          id: link.id,
          origin_id: link.origin_id,
          origin_slot: link.origin_slot,
          target_id: link.target_id,
          target_slot: link.target_slot,
          type: link.type,
          parentId: link.parentId,
        }
      },
      [this.type, this.node.id, this.index] as const,
    )
  }
}

class NodeWidgetReference {
  constructor(
    readonly index: number,
    readonly node: NodeReference,
  ) {}

  /**
   * @returns The position of the widget's center
   */
  async getPosition(): Promise<Position> {
    const position = await this.node.comfyPage.page.waitForFunction(
      ([id, index]) => {
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found.`)
        const widget = node.widgets?.at(index)
        if (!widget) throw new Error(`Widget ${index} not found.`)
        if (widget.last_y === undefined) {
          window.app!.canvas.setDirty(true, true)
          return null
        }

        const [x, y, w, _h] = node.getBounding()
        const pos = window.app!.canvasPosToClientPos([
          x + w / 2,
          y + window.LiteGraph!['NODE_TITLE_HEIGHT'] + widget.last_y + 1,
        ])
        return pos.every(Number.isFinite) ? pos : null
      },
      [this.node.id, this.index] as const,
    )
    const pos = await position.jsonValue()
    await position.dispose()
    if (!pos) throw new Error('Widget position is unavailable')
    return {
      x: pos[0],
      y: pos[1],
    }
  }

  /**
   * @returns The position of the widget's associated socket
   */
  async getSocketPosition(): Promise<Position> {
    const pos: [number, number] = await this.node.comfyPage.page.evaluate(
      ([id, index]) => {
        const node = window.app!.graph.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found.`)
        const widget = node.widgets?.at(index)
        if (!widget) throw new Error(`Widget ${index} not found.`)

        const slot = node.inputs.find(
          (slot) => slot.widget?.name === widget.name,
        )
        if (!slot) throw new Error(`Socket ${widget.name} not found.`)

        const [x, y] = node.getBounding()
        return window.app!.canvasPosToClientPos([
          x + slot.pos![0],
          y + slot.pos![1] + window.LiteGraph!['NODE_TITLE_HEIGHT'],
        ])
      },
      [this.node.id, this.index] as const,
    )
    return {
      x: pos[0],
      y: pos[1],
    }
  }

  async click() {
    const pos = await this.getPosition()
    await this.node.comfyPage.page.mouse.click(pos.x, pos.y)
    await this.node.comfyPage.nextFrame()
  }

  async disconnect() {
    const { comfyPage } = this.node
    const socket = await this.getSocketPosition()
    await using _control = await comfyPage.keyboard.hold('Control')
    await using _alt = await comfyPage.keyboard.hold('Alt')
    await comfyPage.page.mouse.click(socket.x, socket.y)
    await comfyPage.nextFrame()
  }

  async fillNumber(value: number, name?: string) {
    const { comfyPage } = this.node
    const isVueNodes = await comfyPage.page.evaluate(() =>
      window.app!.extensionManager.setting.get('Comfy.VueNodes.Enabled'),
    )
    if (isVueNodes) {
      const input = comfyPage.vueNodes
        .getNodeLocator(String(this.node.id))
        .getByRole('spinbutton', { name, exact: true })
      await input.fill(String(value))
      await input.press('Tab')
    } else {
      await this.click()
      await comfyPage.nodeOps.fillLegacyWidgetDialog(String(value))
    }
  }

  async dragHorizontal(delta: number) {
    const pos = await this.getPosition()
    await this.node.comfyPage.canvasOps.dragAndDrop(pos, {
      x: pos.x + delta,
      y: pos.y,
    })
  }

  async getValue() {
    return await this.node.comfyPage.page.evaluate(
      ([id, index]) => {
        const node = window.app!.graph.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found.`)
        const widget = node.widgets?.at(index)
        if (!widget) throw new Error(`Widget ${index} not found.`)
        return widget.value
      },
      [this.node.id, this.index] as const,
    )
  }
}
export class NodeReference {
  constructor(
    readonly id: NodeId,
    readonly comfyPage: ComfyPageHost,
  ) {}
  async exists(): Promise<boolean> {
    return await this.comfyPage.page.evaluate((id) => {
      const node = window.app!.canvas.graph!.getNodeById(id)
      return !!node
    }, this.id)
  }
  async expectExists(expected = true): Promise<void> {
    await expect.poll(() => this.exists()).toBe(expected)
  }
  getType(): Promise<string> {
    return this.getProperty('type')
  }
  async centerOnNode(): Promise<void> {
    await this.comfyPage.page.evaluate((id) => {
      const node = window.app!.canvas.graph!.getNodeById(id)
      if (!node) throw new Error(`Node ${id} not found`)
      window.app!.canvas.centerOnNode(node)
    }, this.id)
    await this.comfyPage.nextFrame()
  }
  async getPosition(): Promise<Position> {
    const pos = await this.comfyPage.canvasOps.convertOffsetToCanvas(
      await this.getProperty<[number, number]>('pos'),
    )
    return {
      x: pos[0],
      y: pos[1],
    }
  }
  async getBounding(): Promise<Position & Size> {
    const [x, y, width, height] = await this.comfyPage.page.evaluate((id) => {
      const node = window.app!.canvas.graph!.getNodeById(id)
      if (!node) throw new Error('Node not found')
      return [...node.getBounding()] as [number, number, number, number]
    }, this.id)
    return {
      x,
      y,
      width,
      height,
    }
  }
  /** Page-space bounds of the node's current pos and size, title bar included. */
  async getClientBounding(): Promise<Position & Size> {
    return this.comfyPage.page.evaluate((id) => {
      const app = window.app!
      const node = app.canvas.graph!.getNodeById(id)
      if (!node) throw new Error(`Node ${id} not found`)

      const bounds: Rect = [0, 0, 0, 0]
      if (node.flags.collapsed) node.getBounding(bounds)
      else node.measure(bounds)

      const [x, y, width, height] = bounds
      const [left, top] = app.canvasPosToClientPos([x, y])
      const [right, bottom] = app.canvasPosToClientPos([x + width, y + height])

      return { x: left, y: top, width: right - left, height: bottom - top }
    }, this.id)
  }
  async getSize(): Promise<Size> {
    const size = await this.getProperty<[number, number]>('size')
    return {
      width: size[0],
      height: size[1],
    }
  }
  async getFlags(): Promise<{ collapsed?: boolean; pinned?: boolean }> {
    return await this.getProperty('flags')
  }
  async getTitlePosition(): Promise<Position> {
    const nodePos = await this.getPosition()
    const nodeSize = await this.getSize()
    return { x: nodePos.x + nodeSize.width / 2, y: nodePos.y - 15 }
  }
  async dragBy(
    delta: Position,
    options?: {
      modifiers?: ('Shift' | 'Control' | 'Alt' | 'Meta')[]
    },
  ): Promise<void> {
    const titlePos = await this.comfyPage.canvasOps.toAbsolute(
      await this.getTitlePosition(),
    )
    const target = { x: titlePos.x + delta.x, y: titlePos.y + delta.y }
    const modifiers = options?.modifiers ?? []
    const keyboard = this.comfyPage.page.keyboard
    for (const mod of modifiers) await keyboard.down(mod)
    try {
      await this.comfyPage.canvasOps.dragAndDrop(titlePos, target)
    } finally {
      for (const mod of modifiers) await keyboard.up(mod)
    }
  }
  async isPinned() {
    return !!(await this.getFlags()).pinned
  }
  async isCollapsed() {
    return !!(await this.getFlags()).collapsed
  }
  /**
   * Toggle the node's collapsed state by simulating the same user interaction
   * the runtime uses: DOM collapse button click in Vue mode, canvas icon click
   * in legacy mode. Mode is detected by the presence of a Vue-rendered DOM
   * element with `data-node-id`.
   */
  async toggleCollapse() {
    const vueLocator = this.comfyPage.page.locator(
      `[data-node-id="${this.id}"]`,
    )
    if ((await vueLocator.count()) > 0) {
      await new VueNodeFixture(vueLocator).toggleCollapse()
      return
    }
    await this.click('collapse')
  }
  async isBypassed() {
    return (await this.getProperty<number | null | undefined>('mode')) === 4
  }
  async getProperty<T>(prop: string): Promise<T> {
    return await this.comfyPage.page.evaluate(
      ([id, prop]) => {
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error('Node not found')
        return (node as unknown as Record<string, T>)[prop]
      },
      [this.id, prop] as const,
    )
  }
  /** The player of this node's classic video preview widget, once a video has loaded. */
  async getVideoPreview(): Promise<Locator> {
    const handle = await this.comfyPage.page.waitForFunction((id) => {
      const widget = window
        .app!.canvas.graph!.getNodeById(id)
        ?.widgets?.find(({ name }) => name === 'video-preview')
      return widget && 'id' in widget && typeof widget.id === 'string'
        ? widget.id
        : null
    }, this.id)
    const widgetId = await handle.jsonValue()
    await handle.dispose()
    return this.comfyPage.page
      .locator(`[data-widget-id="${widgetId}"]`)
      .locator('video')
  }
  /** Source of the node's first preview image once decoded, otherwise null. */
  async getDecodedPreviewImageSrc(): Promise<string | null> {
    return await this.comfyPage.page.evaluate((id) => {
      const img = window.app!.canvas.graph!.getNodeById(id)?.imgs?.[0]
      return img?.complete && img.naturalWidth > 0 ? img.src : null
    }, this.id)
  }
  async getOutput(index: number) {
    return new NodeSlotReference('output', index, this)
  }
  async getInput(index: number) {
    return new NodeSlotReference('input', index, this)
  }
  async getInputByName(name: string) {
    return this.getSlotByName('input', name)
  }
  async getOutputByName(name: string) {
    return this.getSlotByName('output', name)
  }
  private async getSlotByName(type: 'input' | 'output', name: string) {
    const index = await this.comfyPage.page.evaluate(
      ([id, type, slotName]) => {
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found`)

        const [slots, label] =
          type === 'input' ? [node.inputs, 'Input'] : [node.outputs, 'Output']
        const slotIndex = slots.findIndex((slot) => slot.name === slotName)
        if (slotIndex < 0) {
          throw new Error(`${label} "${slotName}" not found on node ${id}`)
        }

        return slotIndex
      },
      [this.id, type, name] as const,
    )

    return new NodeSlotReference(type, index, this)
  }
  async getWidget(index: number) {
    return new NodeWidgetReference(index, this)
  }
  async getWidgetByName(name: string) {
    const index = await this.comfyPage.page.evaluate(
      ([id, widgetName]) => {
        const node = window.app!.canvas.graph!.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found`)

        const widgetIndex =
          node.widgets?.findIndex((widget) => widget.name === widgetName) ?? -1
        if (widgetIndex < 0) {
          throw new Error(`Widget "${widgetName}" not found on node ${id}`)
        }

        return widgetIndex
      },
      [this.id, name] as const,
    )

    return new NodeWidgetReference(index, this)
  }
  async getPromotedTextWidget(name: string) {
    const vueNode = this.comfyPage.vueNodes.getNodeLocator(String(this.id))
    if (this.comfyPage.isVueNodes) {
      return vueNode.getByRole('textbox', { name, exact: true })
    }

    const position = await (await this.getWidgetByName(name)).getPosition()
    const textboxes = this.comfyPage.page.getByRole('textbox', {
      name,
      exact: true,
    })
    const boxes = await textboxes.evaluateAll((elements) =>
      elements.map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x, y, width, height }
      }),
    )
    const closestIndex = boxes.reduce(
      (best, box, index) => {
        const distance = Math.hypot(
          box.x + box.width / 2 - position.x,
          box.y + box.height / 2 - position.y,
        )
        return distance < best.distance ? { index, distance } : best
      },
      { index: -1, distance: Number.POSITIVE_INFINITY },
    ).index
    if (closestIndex < 0) {
      throw new Error(
        `Text widget "${name}" for node ${this.id} was not rendered`,
      )
    }
    return textboxes.nth(closestIndex)
  }
  async fillPromotedTextWidget(name: string, value: string): Promise<void> {
    const widget = await this.getPromotedTextWidget(name)
    await widget.fill(value)
    await expect(widget).toHaveValue(value)
    await expect
      .poll(async () => (await this.getWidgetByName(name)).getValue())
      .toBe(value)
  }
  async expectPromotedTextWidgetValue(
    name: string,
    value: string,
  ): Promise<void> {
    const widget = await this.getPromotedTextWidget(name)
    await expect(widget).toHaveValue(value)
    await expect
      .poll(async () => (await this.getWidgetByName(name)).getValue())
      .toBe(value)
  }
  async select(): Promise<void> {
    if (this.comfyPage.isVueNodes) {
      await this.comfyPage.vueNodes.selectNode(String(this.id))
    } else {
      await this.comfyPage.page.evaluate((id) => {
        const node = window.app!.canvas.graph?.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found`)
        window.app!.canvas.deselectAll()
        window.app!.canvas.selectNode(node)
      }, this.id)
      await this.comfyPage.nextFrame()
    }
  }
  async click(
    position: 'title' | 'collapse',
    options?: {
      button?: 'left' | 'right' | 'middle'
      modifiers?: ('Shift' | 'Control' | 'Alt' | 'Meta')[]
      moveMouseToEmptyArea?: boolean
    },
  ) {
    let clickPos: Position
    switch (position) {
      case 'title':
        clickPos = await this.getTitlePosition()
        break
      case 'collapse': {
        const nodePos = await this.getPosition()
        clickPos = { x: nodePos.x + 5, y: nodePos.y - 10 }
        break
      }
      default:
        throw new Error(`Invalid click position ${position}`)
    }

    const moveMouseToEmptyArea = options?.moveMouseToEmptyArea
    if (options) {
      delete options.moveMouseToEmptyArea
    }

    await this.comfyPage.canvasOps.mouseClickAt(clickPos, options)
    if (moveMouseToEmptyArea) {
      await this.comfyPage.canvasOps.moveMouseToEmptyArea()
    }
  }
  async copy() {
    await this.click('title')
    await this.comfyPage.clipboard.copy()
  }
  async duplicate(): Promise<NodeReference> {
    const getNodeIds = () =>
      this.comfyPage.page.evaluate(() =>
        window.app!.canvas.graph!.nodes.map((node) => String(node.id)),
      )
    const existingIds = new Set(await getNodeIds())

    await this.copy()
    await this.comfyPage.clipboard.paste()

    const getAddedIds = async () =>
      (await getNodeIds()).filter((id) => !existingIds.has(id))
    await expect.poll(getAddedIds).toHaveLength(1)
    const [addedId] = await getAddedIds()
    if (!addedId) throw new Error(`Copy of node ${this.id} was not created`)
    return this.comfyPage.nodeOps.getNodeRefById(addedId)
  }
  async delete(): Promise<void> {
    await this.select()
    await this.comfyPage.keyboard.delete()
  }
  async connectWidget(
    originSlotIndex: number,
    targetNode: NodeReference,
    targetWidgetIndex: number,
  ) {
    const originSlot = await this.getOutput(originSlotIndex)
    const targetWidget = await targetNode.getWidget(targetWidgetIndex)
    await this.comfyPage.canvasOps.dragAndDrop(
      await originSlot.getPosition(),
      await targetWidget.getSocketPosition(),
    )
    return originSlot
  }
  async connectOutput(
    originSlotIndex: number,
    targetNode: NodeReference,
    targetSlotIndex: number,
  ) {
    const originSlot = await this.getOutput(originSlotIndex)
    const targetSlot = await targetNode.getInput(targetSlotIndex)
    await this.comfyPage.canvasOps.dragAndDrop(
      await originSlot.getPosition(),
      await targetSlot.getPosition(),
    )
    return originSlot
  }
  async getContextMenuOptionNames() {
    await this.click('title', { button: 'right' })
    const ctx = this.comfyPage.page.locator('.litecontextmenu')
    return await ctx.locator('.litemenu-entry').allInnerTexts()
  }
  async clickContextMenuOption(optionText: string) {
    await this.click('title', { button: 'right' })
    await this.comfyPage.contextMenu.clickMenuItem(optionText)
  }
  async convertToSubgraph() {
    await this.clickContextMenuOption('Convert to Subgraph')
    await this.comfyPage.nextFrame()
    const nodes =
      await this.comfyPage.nodeOps.getNodeRefsByTitle('New Subgraph')
    if (nodes.length !== 1) {
      throw new Error(
        `Did not find single subgraph node (found=${nodes.length})`,
      )
    }
    return nodes[0]
  }
  async navigateIntoSubgraph() {
    const titleHeight = await this.comfyPage.page.evaluate(() => {
      return window.LiteGraph!['NODE_TITLE_HEIGHT']
    })
    const nodePos = await this.getPosition()
    const nodeSize = await this.getSize()

    // Try multiple positions to avoid DOM widget interference
    const clickPositions = [
      { x: nodePos.x + nodeSize.width / 2, y: nodePos.y + titleHeight + 5 },
      {
        x: nodePos.x + nodeSize.width / 2,
        y: nodePos.y + nodeSize.height / 2,
      },
      { x: nodePos.x + 20, y: nodePos.y + titleHeight + 5 },
    ]

    // Click the enter_subgraph title button (top-right of title bar).
    // This is more reliable than dblclick on the node body because
    // promoted DOM widgets can overlay the body and intercept events.
    const subgraphButtonPos = {
      x: nodePos.x + nodeSize.width - 15,
      y: nodePos.y - titleHeight / 2,
    }

    const graphIdBefore = await this.comfyPage.page.evaluate(
      () => window.app!.canvas.graph?.id ?? null,
    )

    const checkEnteredNewSubgraph = async () => {
      return this.comfyPage.page.evaluate((prevId) => {
        const graph = window.app!.canvas.graph
        return !!graph && 'inputNode' in graph && graph.id !== prevId
      }, graphIdBefore)
    }

    await expect(async () => {
      // Try just clicking the enter button first
      await this.comfyPage.canvasOps.mouseClickAt({ x: 250, y: 250 })

      await this.comfyPage.canvasOps.mouseClickAt(subgraphButtonPos)

      if (await checkEnteredNewSubgraph()) return

      for (const position of clickPositions) {
        // Clear any selection first
        await this.comfyPage.canvasOps.mouseClickAt({ x: 250, y: 250 })

        // Double-click to enter subgraph
        await this.comfyPage.canvasOps.mouseDblclickAt(position)

        if (await checkEnteredNewSubgraph()) return
      }
      throw new Error('Not in subgraph yet')
    }).toPass({ timeout: 5000, intervals: [100, 200, 500] })
  }
}
