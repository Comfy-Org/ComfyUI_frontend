import type { Locator, Page } from '@playwright/test'

import { WidgetSelectDefaultFixture } from '@e2e/fixtures/components/WidgetSelectDefault'
import { SettingsHelper } from '@e2e/fixtures/helpers/SettingsHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { comfyExpect as expect } from '@e2e/fixtures/utils/customMatchers'
import { getSlotKey } from '@/renderer/core/layout/slots/slotIdentifier'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

const GRAPH_SIZE_GROWTH: [number, number] = [90, 100]
const DBLCLICK_DELAY_KEEPING_DOWNS_IN_SEPARATE_FRAMES_MS = 5

export class VueNodeHelpers {
  public readonly nodes: Locator
  public readonly emphasizedNodes: Locator

  constructor(private page: Page) {
    this.nodes = page.locator('[data-node-id]')
    this.emphasizedNodes = page.locator('[data-node-id][data-emphasized]')
  }

  getNodeLocator(nodeId: string): Locator {
    return this.page.locator(`[data-node-id="${nodeId}"]`)
  }

  getNodeInnerWrapper(nodeId: string): Locator {
    return this.getNodeLocator(nodeId).getByTestId(TestIds.node.innerWrapper)
  }

  getInputSlotRow(nodeId: string, slotIndex: number): Locator {
    return this.getNodeLocator(nodeId)
      .locator('.lg-slot--input')
      .filter({
        has: this.page.locator(
          `[data-slot-key="${getSlotKey(toNodeId(nodeId), slotIndex, true)}"]`,
        ),
      })
  }

  getInputSlotConnectionDot(nodeId: string, slotIndex: number): Locator {
    return this.getInputSlotRow(nodeId, slotIndex).getByTestId(
      TestIds.node.slotConnectionDot,
    )
  }

  getOutputSlotRow(nodeId: string, slotIndex: number): Locator {
    return this.getNodeLocator(nodeId)
      .locator('.lg-slot--output')
      .filter({
        has: this.page.locator(
          `[data-slot-key="${getSlotKey(toNodeId(nodeId), slotIndex, false)}"]`,
        ),
      })
  }

  getOutputSlotConnectionDot(nodeId: string, slotIndex: number): Locator {
    return this.getOutputSlotRow(nodeId, slotIndex).getByTestId(
      TestIds.node.slotConnectionDot,
    )
  }

  async waitForSlotLayout(nodeId: string): Promise<void> {
    await expect
      .poll(() =>
        this.getNodeLocator(nodeId).evaluate((element, id) => {
          const app = window.app!
          const node = app.canvas.graph!.getNodeById(id)!
          const errors = [
            ...node.inputs.map((_, index) => ({
              key: `${id}-in-${index}`,
              position: node.getInputPos(index),
            })),
            ...node.outputs.map((_, index) => ({
              key: `${id}-out-${index}`,
              position: node.getOutputPos(index),
            })),
          ].flatMap(({ key, position }) => {
            const dot = element.querySelector(`[data-slot-key="${key}"]`)
            if (!dot) return []
            const rect = dot.getBoundingClientRect()
            const [, y] = app.canvasPosToClientPos(position)
            return [
              Math.abs(y - rect.top - rect.height / 2) / app.canvas.ds.scale,
            ]
          })
          return errors.length ? Math.max(...errors) : Infinity
        }, toNodeId(nodeId)),
      )
      .toBeLessThan(0.5)
  }

  getNodeByTitle(title: string | RegExp): Locator {
    return this.page.locator('[data-node-id]').filter({
      has: this.page.getByTestId('node-title').filter({ hasText: title }),
    })
  }

  async getNodeCount(): Promise<number> {
    return await this.nodes.count()
  }

  async getNodeIds(): Promise<string[]> {
    return await this.nodes.evaluateAll((nodes) =>
      nodes
        .map((n) => n.getAttribute('data-node-id'))
        .filter((id): id is string => id !== null),
    )
  }

  async expectGraphSizeGrowth(nodeId: string, label: string): Promise<void> {
    const node = this.getNodeLocator(nodeId)
    const before = await node.boundingBox()
    if (!before) throw new Error(`${label}: node is not rendered`)

    const scale = await this.page.evaluate(
      ({ id, growth }) => {
        const node = window.app?.canvas.graph?.getNodeById(id)
        if (!node) throw new Error(`Node ${id} not found`)

        node.setSize([
          node.renderingSize[0] + growth[0],
          node.renderingSize[1] + growth[1],
        ])
        return window.app!.canvas.ds.scale
      },
      { id: toNodeId(nodeId), growth: GRAPH_SIZE_GROWTH },
    )

    await expect(node, label).toHaveBounds({
      ...before,
      width: before.width + GRAPH_SIZE_GROWTH[0] * scale,
      height: before.height + GRAPH_SIZE_GROWTH[1] * scale,
    })
  }

  async selectNode(nodeId: string): Promise<void> {
    await this.page
      .locator(`[data-node-id="${nodeId}"] .lg-node-header`)
      .click()
  }

  async selectNodes(nodeIds: string[]): Promise<void> {
    if (nodeIds.length === 0) return

    await this.selectNode(nodeIds[0])

    for (let i = 1; i < nodeIds.length; i++) {
      await this.page
        .locator(`[data-node-id="${nodeIds[i]}"] .lg-node-header`)
        .click({
          modifiers: ['Control'],
        })
    }
  }

  async clearSelection(): Promise<void> {
    await this.page.mouse.click(50, 50)
  }

  async deleteSelected(): Promise<void> {
    await this.page.locator('#graph-canvas').focus()
    await this.page.keyboard.press('Delete')
  }

  async deleteNode(nodeId: string): Promise<void> {
    await this.selectNode(nodeId)
    await this.deleteSelected()
  }

  async renameNode(nodeId: string, newTitle: string): Promise<void> {
    const title = this.getNodeLocator(nodeId).getByTestId('node-title')
    await title.dblclick({
      delay: DBLCLICK_DELAY_KEEPING_DOWNS_IN_SEPARATE_FRAMES_MS,
    })
    const input = title.getByTestId('node-title-input')
    await input.fill(newTitle)
    await input.press('Enter')
  }

  async deleteSelectedWithBackspace(): Promise<void> {
    await this.page.locator('#graph-canvas').focus()
    await this.page.keyboard.press('Backspace')
  }

  async getNodeIdByTitle(title: string | RegExp): Promise<string> {
    const node = this.getNodeByTitle(title).first()
    await node.waitFor({ state: 'visible' })

    const nodeId = await node.evaluate((el) => el.getAttribute('data-node-id'))
    if (!nodeId) {
      throw new Error(
        `Vue node titled "${title}" is missing its data-node-id attribute`,
      )
    }

    return nodeId
  }

  async getFixtureByTitle(title: string | RegExp): Promise<VueNodeFixture> {
    const nodeId = await this.getNodeIdByTitle(title)
    return new VueNodeFixture(this.getNodeLocator(nodeId))
  }

  async setEnabled(enabled: boolean): Promise<void> {
    const settings = new SettingsHelper(this.page)
    if ((await settings.getSetting('Comfy.VueNodes.Enabled')) !== enabled) {
      await settings.setSetting('Comfy.VueNodes.Enabled', enabled)
    }
    await this.waitForNodes()
  }

  async waitForNodes(): Promise<void> {
    await this.page.waitForFunction(
      () => window.app?.extensionManager && window.app.canvas.graph,
    )
    const expectsNodes = await this.page.evaluate(
      () =>
        window.app!.extensionManager.setting.get('Comfy.VueNodes.Enabled') &&
        window.app!.canvas.graph!.nodes.length > 0,
    )
    if (expectsNodes) {
      await expect(this.nodes.first()).toBeVisible()
    } else {
      await expect(this.nodes).toHaveCount(0)
    }
  }

  getWidgetByName(nodeTitle: string, widgetName: string): Locator {
    return this.getNodeByTitle(nodeTitle).getByLabel(widgetName, {
      exact: true,
    })
  }

  getWidgetRowByLabel(node: string | Locator, widgetName: string): Locator {
    const widgetLabel = this.page
      .getByTestId(TestIds.widgets.layoutFieldLabel)
      .and(this.page.getByText(widgetName, { exact: true }))

    const root = typeof node === 'string' ? this.getNodeByTitle(node) : node
    return root.getByTestId(TestIds.widgets.widget).filter({ has: widgetLabel })
  }

  async selectComboOption(
    nodeTitle: string,
    widgetName: string,
    optionName: string,
  ): Promise<void> {
    await new WidgetSelectDefaultFixture(
      this.getNodeByTitle(nodeTitle),
      widgetName,
    ).selectOption(optionName)
  }

  getInputNumberControls(widget: Locator) {
    return {
      input: widget.locator('input'),
      decrementButton: widget.getByTestId(TestIds.widgets.decrement),
      incrementButton: widget.getByTestId(TestIds.widgets.increment),
      valueControl: widget.getByTestId(TestIds.widgets.valueControl),
    }
  }

  getNumberWidgetInput(node: string | Locator, widgetName: string): Locator {
    return this.getWidgetRowByLabel(node, widgetName).getByRole('spinbutton', {
      name: widgetName,
    })
  }

  async editAndCommitNumber(
    nodeTitle: string,
    widgetName: string,
    value: string,
  ): Promise<void> {
    const nodeId = await this.getNodeIdByTitle(nodeTitle)
    const input = this.getNumberWidgetInput(
      this.getNodeLocator(nodeId),
      widgetName,
    )
    await input.fill(value)
    await input.press('Enter')
    await expect
      .poll(() =>
        this.page.evaluate(
          ({ nodeId, widgetName }) =>
            window
              .app!.graph.getNodeById(nodeId)
              ?.widgets?.find((widget) => widget.name === widgetName)?.value,
          { nodeId: toNodeId(nodeId), widgetName },
        ),
      )
      .toBe(Number(value))
    await new VueNodeFixture(this.getNodeLocator(nodeId)).title.click()
  }

  async setInputNumberValue(widget: Locator, value: string): Promise<void> {
    const { input } = this.getInputNumberControls(widget)
    await input.fill(value)
    await input.blur()
    await expect(input).toHaveAttribute('aria-valuenow', String(Number(value)))
  }

  getSubgraphEnterButton(nodeId?: string): Locator {
    const root = nodeId ? this.getNodeLocator(nodeId) : this.page
    return root.getByTestId(TestIds.widgets.subgraphEnterButton).first()
  }

  async enterSubgraph(nodeId?: string): Promise<void> {
    const editButton = this.getSubgraphEnterButton(nodeId)

    const box = await editButton.boundingBox()
    if (!box) {
      throw new Error(
        'subgraph-enter-button has no bounding box: element may be hidden or not in DOM',
      )
    }
    await editButton.click({
      position: { x: box.width / 2, y: box.height * 0.75 },
    })
  }
  async isSlotConnected(slot: Locator) {
    const key = await slot.getByTestId('slot-dot').getAttribute('data-slot-key')
    if (!key) return false

    const [rawNodeId, type, slotId] = key.split('-')
    const nodeId = toNodeId(rawNodeId)
    return await this.page.evaluate(
      ([nodeId, type, slotId]) => {
        const node = app?.canvas.graph?.getNodeById(nodeId)
        if (!node) return false

        return type === 'in'
          ? node.inputs[Number(slotId)]?.link !== null
          : !!node.outputs[Number(slotId)]?.links?.length
      },
      [nodeId, type, slotId] as const,
    )
  }
}
