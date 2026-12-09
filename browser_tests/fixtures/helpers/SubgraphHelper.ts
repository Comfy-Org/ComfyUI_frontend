import type { Point2D } from '@comfyorg/shared-frontend-utils/geometry'
import { expect } from '@playwright/test'
import type { ConsoleMessage, Locator, Page } from '@playwright/test'

import type {
  CanvasPointerEvent,
  Subgraph
} from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { parseNodeId, toNodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import type { CanvasHelper } from '@e2e/fixtures/helpers/CanvasHelper'
import type { ComfyMenu } from '@e2e/fixtures/components/ComfyMenu'
import type { CommandHelper } from '@e2e/fixtures/helpers/CommandHelper'
import type { ContextMenu } from '@e2e/fixtures/components/ContextMenu'
import type { NodeOperationsHelper } from '@e2e/fixtures/helpers/NodeOperationsHelper'
import type { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { WorkflowHelper } from '@e2e/fixtures/helpers/WorkflowHelper'
import { SubgraphEditor } from '@e2e/fixtures/components/SubgraphEditor'
import { TestIds } from '@e2e/fixtures/selectors'
import type { Position, Size } from '@e2e/fixtures/types'
import type { NodeReference } from '@e2e/fixtures/utils/litegraphUtils'
import { SubgraphSlotReference } from '@e2e/fixtures/utils/litegraphUtils'
import { getAllHostPromotedWidgets } from '@e2e/fixtures/utils/promotedWidgets'
import type { PromotedWidgetEntry } from '@e2e/fixtures/utils/promotedWidgets'

export interface GraphTopology {
  nodes: string[]
  links: [string, number, string, number][]
}

export interface SubgraphHostIdentity {
  type: string
  subgraphId: string
}

type ComfyPageHost = ComfyPageCore & {
  readonly vueNodes: VueNodeHelpers
  readonly contextMenu: ContextMenu
  readonly canvas: Locator
  readonly canvasOps: CanvasHelper
  readonly workflow: WorkflowHelper
  readonly nodeOps: NodeOperationsHelper
  readonly isVueNodes: boolean
  readonly selectionToolbox: Locator
  readonly menu: ComfyMenu
  readonly command: CommandHelper
} & ConstructorParameters<typeof SubgraphSlotReference>[2]

interface SubgraphDefinitionRow {
  name: string
  nodes: number
  links: number
}

type SubgraphDefinitionInventory = SubgraphDefinitionRow[]

export class SubgraphHelper {
  public readonly editor: SubgraphEditor
  public readonly inputPanel: Locator
  public readonly outputPanel: Locator
  public readonly inputPorts: Locator
  public readonly outputPorts: Locator
  public readonly addInputSocket: Locator
  public readonly addOutputSocket: Locator
  public readonly slotLabelField: Locator

  constructor(private readonly comfyPage: ComfyPageHost) {
    this.editor = new SubgraphEditor(comfyPage)
    this.slotLabelField = comfyPage.page
      .getByTestId('name-field')
      .getByRole('textbox', { name: 'Rename Slot' })
    const { subgraphIo, node } = TestIds
    this.inputPanel = comfyPage.page.getByTestId(subgraphIo.inputPanel)
    this.outputPanel = comfyPage.page.getByTestId(subgraphIo.outputPanel)
    this.inputPorts = this.inputPanel.getByTestId(subgraphIo.inputPort)
    this.outputPorts = this.outputPanel.getByTestId(subgraphIo.outputPort)
    this.addInputSocket = this.inputPanel
      .getByTestId(subgraphIo.addInput)
      .getByTestId(node.slotConnectionDot)
    this.addOutputSocket = this.outputPanel
      .getByTestId(subgraphIo.addOutput)
      .getByTestId(node.slotConnectionDot)
  }

  private get page(): Page {
    return this.comfyPage.page
  }

  inputPort(name: string): Locator {
    return this.inputPorts.and(
      this.inputPanel.getByLabel(name, { exact: true })
    )
  }

  inputSocket(name: string): Locator {
    return this.inputPort(name).getByTestId(TestIds.node.slotConnectionDot)
  }

  inputWidget(name: string): Locator {
    return this.inputPanel.locator(`[data-widget-name="${name}"]`)
  }

  /** The input port's vertical offset on screen relative to the input node. */
  async inputPortScreenY(name: string): Promise<number> {
    return this.page.evaluate((name) => {
      const canvas = window.app?.canvas
      const port = canvas?.subgraph?.inputNode.slots.find(
        (slot) => slot.name === name
      )
      if (!canvas || !port) throw new Error(`Expected subgraph input ${name}`)
      return port.pos[1] * canvas.ds.scale
    }, name)
  }

  async fillInput(name: string, value: string): Promise<void> {
    const input = this.inputPanel.getByRole('textbox', { name, exact: true })
    await input.fill(value)
    await input.blur()
  }

  /**
   * Core helper method for interacting with subgraph I/O slots.
   * Handles both input/output slots and both right-click/double-click actions.
   *
   * @param slotType - 'input' or 'output'
   * @param action - 'rightClick' or 'doubleClick'
   * @param slotName - Optional specific slot name to target
   */
  private async interactWithSubgraphSlot(
    slotType: 'input' | 'output',
    action: 'rightClick' | 'doubleClick',
    slotName?: string
  ): Promise<void> {
    const foundSlot = await this.page.evaluate(
      async (params) => {
        const { slotType, action, targetSlotName } = params
        const app = window.app!
        const currentGraph = app.canvas.graph!

        // Check if we're in a subgraph
        if (!('inputNode' in currentGraph)) {
          throw new Error(
            'Not in a subgraph - this method only works inside subgraphs'
          )
        }

        const subgraph = currentGraph

        // Get the appropriate node and slots
        const node =
          slotType === 'input' ? subgraph.inputNode : subgraph.outputNode
        const slots = slotType === 'input' ? subgraph.inputs : subgraph.outputs

        if (slots.length === 0) {
          throw new Error(`No ${slotType} slots found in subgraph`)
        }

        // Filter slots based on target name and action type
        const slotsToTry = targetSlotName
          ? slots.filter((slot) => slot.name === targetSlotName)
          : action === 'rightClick'
            ? slots
            : [slots[0]] // Right-click tries all, double-click uses first

        if (slotsToTry.length === 0) {
          throw new Error(
            targetSlotName
              ? `${slotType} slot '${targetSlotName}' not found`
              : `No ${slotType} slots available to try`
          )
        }

        type SlotInteractionResult =
          | (Point2D & { success: true; slotName: string })
          | { success: false }

        const createCanvasPointerEvent = (
          canvasX: number,
          canvasY: number,
          button: number
        ): CanvasPointerEvent =>
          Object.assign(new PointerEvent('pointerdown', { button }), {
            canvasX,
            canvasY,
            deltaX: 0,
            deltaY: 0,
            safeOffsetX: 0,
            safeOffsetY: 0
          })

        const tryRightClick = (): SlotInteractionResult => {
          for (const slot of slotsToTry) {
            const event = createCanvasPointerEvent(
              slot.pos[0],
              slot.pos[1],
              2 // Right mouse button
            )

            node.onPointerDown(
              event,
              app.canvas.pointer,
              app.canvas.linkConnector
            )
            return {
              success: true,
              slotName: slot.name,
              x: slot.pos[0],
              y: slot.pos[1]
            }
          }
          return { success: false }
        }

        const tryDoubleClick = (): SlotInteractionResult => {
          const slot = slotsToTry[0]
          const rect = slot.boundingRect
          const testX = rect[0] + rect[2] / 2 // x + width/2
          const testY = rect[1] + rect[3] / 2 // y + height/2

          const event = createCanvasPointerEvent(
            testX,
            testY,
            0 // Left mouse button
          )

          node.onPointerDown(
            event,
            app.canvas.pointer,
            app.canvas.linkConnector
          )

          // Trigger double-click
          if (app.canvas.pointer.onDoubleClick) {
            app.canvas.pointer.onDoubleClick(event)
          }

          return { success: true, slotName: slot.name, x: testX, y: testY }
        }

        return action === 'rightClick' ? tryRightClick() : tryDoubleClick()
      },
      { slotType, action, targetSlotName: slotName }
    )

    if (!foundSlot.success) {
      const actionText =
        action === 'rightClick' ? 'open context menu for' : 'double-click'
      throw new Error(
        slotName
          ? `Could not ${actionText} ${slotType} slot '${slotName}'`
          : `Could not find any ${slotType} slot to ${actionText}`
      )
    }

    // Wait for the appropriate UI element to appear
    if (action === 'rightClick') {
      await this.page.locator('.litemenu-entry').first().waitFor({
        state: 'visible',
        timeout: 5000
      })
    } else {
      await this.comfyPage.nextFrame()
    }
  }

  /**
   * Right-clicks on a subgraph input slot to open the context menu.
   * Must be called when inside a subgraph.
   *
   * This method uses the actual slot positions from the subgraph.inputs array,
   * which contain the correct coordinates for each input slot. These positions
   * are different from the visual node positions and are specifically where
   * the slots are rendered on the input node.
   *
   * @param inputName Optional name of the specific input slot to target (e.g., 'text').
   *                  If not provided, tries all available input slots until one works.
   * @returns Promise that resolves when the context menu appears
   */
  async rightClickInputSlot(inputName?: string): Promise<void> {
    return this.interactWithSubgraphSlot('input', 'rightClick', inputName)
  }

  /**
   * Right-clicks on a subgraph output slot to open the context menu.
   * Must be called when inside a subgraph.
   *
   * Similar to rightClickInputSlot but for output slots.
   *
   * @param outputName Optional name of the specific output slot to target.
   *                   If not provided, tries all available output slots until one works.
   * @returns Promise that resolves when the context menu appears
   */
  async rightClickOutputSlot(outputName?: string): Promise<void> {
    return this.interactWithSubgraphSlot('output', 'rightClick', outputName)
  }

  /**
   * Double-clicks on a subgraph input slot to rename it.
   * Must be called when inside a subgraph.
   *
   * @param inputName Optional name of the specific input slot to target (e.g., 'text').
   *                  If not provided, tries the first available input slot.
   * @returns Promise that resolves when the rename dialog appears
   */
  async doubleClickInputSlot(inputName?: string): Promise<void> {
    return this.interactWithSubgraphSlot('input', 'doubleClick', inputName)
  }

  /**
   * Double-clicks on a subgraph output slot to rename it.
   * Must be called when inside a subgraph.
   *
   * @param outputName Optional name of the specific output slot to target.
   *                   If not provided, tries the first available output slot.
   * @returns Promise that resolves when the rename dialog appears
   */
  async doubleClickOutputSlot(outputName?: string): Promise<void> {
    return this.interactWithSubgraphSlot('output', 'doubleClick', outputName)
  }

  /**
   * Get a reference to a subgraph input slot
   */
  getInputSlot(slotName?: string): SubgraphSlotReference {
    return new SubgraphSlotReference('input', slotName || '', this.comfyPage)
  }

  /**
   * Get a reference to a subgraph output slot
   */
  getOutputSlot(slotName?: string): SubgraphSlotReference {
    return new SubgraphSlotReference('output', slotName || '', this.comfyPage)
  }

  async getInputBounds(): Promise<Position & Size> {
    return await this.getIoNodeBounds('input')
  }

  private async getIoNodeBounds(
    side: 'input' | 'output'
  ): Promise<Position & Size> {
    return await this.page.evaluate((side) => {
      const graph = app!.canvas.graph as Subgraph
      const ioNode = side === 'input' ? graph.inputNode : graph.outputNode
      const { pos, size } = ioNode.boundingRect
      const [x, y] = app!.canvas.ds.convertOffsetToCanvas(pos)
      const width = size[0] * app!.canvas.ds.scale
      const height = size[1] * app!.canvas.ds.scale
      return { x, y, width, height }
    }, side)
  }

  /** Asserts each canvas IO node spans exactly its Vue IO panel. */
  async expectIoNodesOnPanels(when: string): Promise<void> {
    await expect(async () => {
      const canvas = await this.comfyPage.canvas.boundingBox()
      if (!canvas) throw new Error(`Canvas has no box ${when}`)
      for (const side of ['input', 'output'] as const) {
        const locator = side === 'input' ? this.inputPanel : this.outputPanel
        const panel = await locator.boundingBox()
        if (!panel) throw new Error(`${side} panel has no box ${when}`)
        const node = await this.getIoNodeBounds(side)
        const label = `${side} node`
        expect(node.x, `${label} x ${when}`).toBeCloseTo(panel.x - canvas.x, 0)
        expect(node.y, `${label} y ${when}`).toBeCloseTo(panel.y - canvas.y, 0)
        expect(node.width, `${label} width ${when}`).toBeCloseTo(panel.width, 0)
        expect(node.height, `${label} height ${when}`).toBeCloseTo(
          panel.height,
          0
        )
      }
    }).toPass({ timeout: 5000 })
  }

  /**
   * Connect a regular node output to a subgraph input.
   * This creates a new input slot on the subgraph if targetInputName is not provided.
   */
  async connectToInput(
    sourceNode: NodeReference,
    sourceSlotIndex: number,
    targetInputName?: string
  ): Promise<void> {
    const sourceSlot = await sourceNode.getOutput(sourceSlotIndex)
    const targetSlot = this.getInputSlot(targetInputName)

    const targetPosition = targetInputName
      ? await targetSlot.getPosition() // Connect to existing slot
      : await targetSlot.getOpenSlotPosition() // Create new slot

    await this.comfyPage.canvasOps.dragAndDrop(
      await sourceSlot.getPosition(),
      targetPosition
    )
    await this.comfyPage.nextFrame()
  }

  /**
   * Connect a subgraph input to a regular node input.
   * This creates a new input slot on the subgraph if sourceInputName is not provided.
   */
  async connectFromInput(
    targetNode: NodeReference,
    targetSlotIndex: number,
    sourceInputName?: string
  ): Promise<void> {
    const sourceSlot = this.getInputSlot(sourceInputName)
    const targetSlot = await targetNode.getInput(targetSlotIndex)

    const sourcePosition = sourceInputName
      ? await sourceSlot.getPosition() // Connect from existing slot
      : await sourceSlot.getOpenSlotPosition() // Create new slot

    const targetPosition = await targetSlot.getPosition()

    await this.comfyPage.canvasOps.dragAndDrop(sourcePosition, targetPosition)
    await this.comfyPage.nextFrame()
  }

  /**
   * Connect a regular node output to a subgraph output.
   * This creates a new output slot on the subgraph if targetOutputName is not provided.
   */
  async connectToOutput(
    sourceNode: NodeReference,
    sourceSlotIndex: number,
    targetOutputName?: string
  ): Promise<void> {
    const sourceSlot = await sourceNode.getOutput(sourceSlotIndex)
    const targetSlot = this.getOutputSlot(targetOutputName)

    const targetPosition = targetOutputName
      ? await targetSlot.getPosition() // Connect to existing slot
      : await targetSlot.getOpenSlotPosition() // Create new slot

    await this.comfyPage.canvasOps.dragAndDrop(
      await sourceSlot.getPosition(),
      targetPosition
    )
    await this.comfyPage.nextFrame()
  }

  /**
   * Connect a subgraph output to a regular node input.
   * This creates a new output slot on the subgraph if sourceOutputName is not provided.
   */
  async connectFromOutput(
    targetNode: NodeReference,
    targetSlotIndex: number,
    sourceOutputName?: string
  ): Promise<void> {
    const sourceSlot = this.getOutputSlot(sourceOutputName)
    const targetSlot = await targetNode.getInput(targetSlotIndex)

    const sourcePosition = sourceOutputName
      ? await sourceSlot.getPosition() // Connect from existing slot
      : await sourceSlot.getOpenSlotPosition() // Create new slot

    await this.comfyPage.canvasOps.dragAndDrop(
      sourcePosition,
      await targetSlot.getPosition()
    )
    await this.comfyPage.nextFrame()
  }

  /**
   * Disconnects the interior link feeding a promoted input.
   *
   * Must be called from inside the subgraph.
   */
  async disconnectPromotedInput(
    interiorNode: NodeReference,
    inputName: string
  ) {
    const slot = await interiorNode.getInputByName(inputName)
    await slot.removeLinks()
    await this.comfyPage.nextFrame()
    await slot.expectLinkCount(0, 'Interior link should be disconnected')

    return slot
  }

  /**
   * Disconnects and reconnects the interior link feeding a promoted input.
   *
   * Must be called from inside the subgraph.
   */
  async rebindPromotedInput(
    interiorNode: NodeReference,
    inputName: string
  ): Promise<void> {
    const slot = await this.disconnectPromotedInput(interiorNode, inputName)

    await this.connectFromInput(interiorNode, slot.index, inputName)
    await slot.expectLinkCount(1, 'Interior link should be restored')
  }

  async promoteWidget(nodeLocator: Locator, widgetName: string): Promise<void> {
    const widget = nodeLocator.getByTestId(TestIds.widgets.widget).filter({
      has: this.page.getByLabel(widgetName, { exact: true })
    })
    await this.comfyPage.contextMenu
      .openFor(widget)
      .then((m) => m.clickMenuItemExact(`Promote Widget: ${widgetName}`))
  }

  async createWithPromotedAdvancedWidget({
    nodeType,
    widgetName
  }: {
    nodeType: string
    widgetName: string
  }): Promise<NodeReference> {
    await this.comfyPage.nodeOps.clearGraph()
    await this.comfyPage.nodeOps.waitForGraphNodes(0)
    const node = await this.comfyPage.nodeOps.addNode(
      nodeType,
      {},
      { x: 500, y: 200 }
    )
    await expect(
      this.comfyPage.vueNodes.getNodeLocator(String(node.id))
    ).toBeVisible()
    await node.click('title')
    const host = await node.convertToSubgraph()
    await this.comfyPage.vueNodes.enterSubgraph(String(host.id))
    const interior = this.comfyPage.vueNodes.getNodeByTitle(nodeType)
    await interior.getByText('Show advanced inputs', { exact: true }).click()
    await this.promoteWidget(interior, widgetName)
    await this.exitViaBreadcrumb()
    return host
  }

  async unpromoteWidget(
    nodeLocator: Locator,
    widgetName: string
  ): Promise<void> {
    const widget = nodeLocator.getByLabel(widgetName, { exact: true })
    await this.comfyPage.contextMenu
      .openForDisabledElement(widget)
      .then((m) => m.clickMenuItemExact(`Un-Promote Widget: ${widgetName}`))
  }

  /**
   * Converts the current canvas selection via the selection toolbox and returns
   * the id of the subgraph node it produced.
   */
  async convertSelectionToSubgraph(): Promise<string> {
    const findSubgraphNodeIds = async () =>
      (await this.comfyPage.nodeOps.getNodeRefsByTitle('New Subgraph')).map(
        (node) => String(node.id)
      )
    const existingIds = new Set(await findSubgraphNodeIds())

    await this.comfyPage.selectionToolbox
      .getByRole('button', {
        name: 'Convert Selection to Subgraph',
        exact: true
      })
      .click()

    const findAddedIds = async () =>
      (await findSubgraphNodeIds()).filter((id) => !existingIds.has(id))
    await expect.poll(findAddedIds).toHaveLength(1)
    const [addedId] = await findAddedIds()
    return addedId
  }

  async unpackViaContextMenu(nodeTitle: string): Promise<void> {
    const node = this.comfyPage.vueNodes.getNodeByTitle(nodeTitle)
    const fixture = await this.comfyPage.vueNodes.getFixtureByTitle(nodeTitle)
    await this.comfyPage.contextMenu.openForVueNode(fixture.header)
    await this.comfyPage.contextMenu.clickMenuItemExact('Unpack Subgraph')
    await expect(node).toHaveCount(0)
    await this.comfyPage.nextFrame()
  }

  async enterSubgraphWithFallback(nodeId: string): Promise<void> {
    const targetNodeId = parseNodeId(nodeId)
    if (!targetNodeId) {
      throw new Error(`Expected a subgraph node id, got ${nodeId}`)
    }

    const enterButton =
      this.comfyPage.vueNodes.getSubgraphEnterButton(targetNodeId)
    if ((await enterButton.count()) > 0) {
      await this.comfyPage.vueNodes.enterSubgraph(targetNodeId)
    } else {
      await this.page.evaluate((id) => {
        const graph = window.app?.canvas.graph
        const node = graph?.getNodeById(id)
        if (!node?.isSubgraphNode()) {
          throw new Error(`Expected visible subgraph node ${id}`)
        }
        window.app!.canvas.setGraph(node.subgraph)
      }, targetNodeId)
    }

    await this.comfyPage.nextFrame()
    await expect.poll(async () => this.isInSubgraph()).toBe(true)
    if (this.comfyPage.isVueNodes) {
      await this.comfyPage.vueNodes.waitForNodes()
    }
  }

  async enterSubgraph(node: NodeReference): Promise<void> {
    const subgraphId = await this.page.evaluate((id) => {
      const host = window.app!.canvas.graph?.getNodeById(id)
      if (!host?.isSubgraphNode()) {
        throw new Error(`Expected visible subgraph node ${id}`)
      }
      return host.subgraph.id
    }, node.id)

    if (this.comfyPage.isVueNodes) {
      await this.comfyPage.vueNodes.enterSubgraph(String(node.id))
      await this.comfyPage.vueNodes.waitForNodes()
    } else {
      await node.navigateIntoSubgraph()
    }
    await expect.poll(() => this.getActiveGraphId()).toBe(subgraphId)
  }

  async isInSubgraph(): Promise<boolean> {
    return this.page.evaluate(() => {
      const graph = window.app!.canvas.graph
      return !!graph && 'inputNode' in graph
    })
  }

  /** ID of the graph currently shown on the canvas (root graph or subgraph). */
  async getActiveGraphId(): Promise<string | null> {
    return this.page.evaluate(() => window.app!.canvas.graph?.id ?? null)
  }

  /** ID of the root graph of the active workflow. */
  async getRootGraphId(): Promise<string | null> {
    return this.page.evaluate(
      () => window.app!.canvas.graph?.rootGraph.id ?? null
    )
  }

  async exitViaBreadcrumb(): Promise<void> {
    const breadcrumb = this.page.getByTestId(TestIds.breadcrumb.subgraph)
    const parentLink = breadcrumb.getByRole('link').first()
    if (await parentLink.isVisible()) {
      await parentLink.click()
    } else {
      await this.page.evaluate(() => {
        const canvas = window.app!.canvas
        const graph = canvas.graph
        if (!graph) return
        canvas.setGraph(graph.rootGraph)
      })
    }

    await this.comfyPage.nextFrame()
    await expect.poll(async () => this.isInSubgraph()).toBe(false)
    if (this.comfyPage.isVueNodes) {
      await this.comfyPage.vueNodes.waitForNodes()
    }
  }

  async countGraphPseudoPreviewEntries(): Promise<number> {
    return this.page.evaluate(() => {
      const graph = window.app!.graph
      return graph.nodes.reduce((count, node) => {
        const proxyWidgets = node.properties.proxyWidgets
        if (!Array.isArray(proxyWidgets)) return count

        return (
          count +
          proxyWidgets.filter(
            (entry) =>
              Array.isArray(entry) &&
              entry.length >= 2 &&
              typeof entry[1] === 'string' &&
              entry[1].startsWith('$$')
          ).length
        )
      }, 0)
    })
  }

  async getHostPromotedTupleSnapshot(): Promise<
    { hostNodeId: string; promotedWidgets: PromotedWidgetEntry[] }[]
  > {
    return getAllHostPromotedWidgets(this.comfyPage)
  }

  async getHostIdentity(node: NodeReference): Promise<SubgraphHostIdentity> {
    return this.page.evaluate((id) => {
      const host = window.app!.rootGraph.getNodeById(id)
      if (!host?.isSubgraphNode()) {
        throw new Error(`Subgraph host ${id} not found`)
      }
      return { type: host.type, subgraphId: host.subgraph.id }
    }, node.id)
  }

  async expectPromotedWidget(
    node: NodeReference,
    name: string,
    expected: SubgraphHostIdentity & { label: string | null; value: unknown }
  ): Promise<void> {
    await expect
      .poll(() =>
        this.page.evaluate(
          ([id, widgetName]) => {
            const host = window.app!.rootGraph.getNodeById(id)
            if (!host?.isSubgraphNode()) return null
            const widget = host.widgets.find(
              (candidate) => candidate.name === widgetName
            )
            return {
              type: host.type,
              subgraphId: host.subgraph.id,
              label: widget?.label ?? null,
              value: widget?.value
            }
          },
          [node.id, name] as const
        )
      )
      .toEqual(expected)
  }

  async expectPersistedHostIds(
    workflowName: string,
    expectedIds: string[]
  ): Promise<void> {
    const workflow =
      await this.comfyPage.workflow.getPersistedWorkflow(workflowName)
    this.expectHostIds(workflow, expectedIds)
  }

  expectHostIds(workflow: ComfyWorkflowJSON, expectedIds: string[]): void {
    const hostIds = workflow.nodes
      .filter((node) =>
        workflow.definitions?.subgraphs.some(
          (subgraph) => subgraph.id === node.type
        )
      )
      .map((node) => String(node.id))
    expect(hostIds).toEqual(expectedIds)
  }

  async getActiveTopology(): Promise<GraphTopology> {
    return this.page.evaluate(() => {
      const graph = window.app!.canvas.graph
      if (!graph) throw new Error('Canvas graph was not loaded')
      return {
        nodes: graph.nodes
          .map((node) => String(node.id))
          .sort((a, b) => a.localeCompare(b)),
        links: [...graph.links.values()]
          .map<[string, number, string, number]>((link) => [
            String(link.origin_id),
            link.origin_slot,
            String(link.target_id),
            link.target_slot
          ])
          .sort((a, b) => a.join(':').localeCompare(b.join(':')))
      }
    })
  }

  async expectActiveTopology(expected: GraphTopology): Promise<void> {
    await expect.poll(() => this.getActiveTopology()).toEqual(expected)
  }

  /** Reads from `window.app.canvas.graph` (viewed root or nested subgraph). */
  async getNodeCount(): Promise<number> {
    return this.page.evaluate(() => {
      return window.app!.canvas.graph!.nodes.length || 0
    })
  }

  async getSlotCount(type: 'input' | 'output'): Promise<number> {
    return this.page.evaluate((slotType: 'input' | 'output') => {
      const graph = window.app!.canvas.graph
      if (!graph || !('inputNode' in graph)) return 0
      return graph[`${slotType}s`].length
    }, type)
  }

  async getInteriorLinkCounts(): Promise<{
    ioLinks: number
    connectedInputs: number
  }> {
    return this.page.evaluate(() => {
      const graph = window.app!.canvas.graph!
      return {
        ioLinks: [...graph.links.values()].filter((link) => link.originIsIoNode)
          .length,
        connectedInputs: graph.nodes
          .flatMap((node) => node.inputs)
          .filter((input) => input.link != null).length
      }
    })
  }

  async getSlotLabel(
    type: 'input' | 'output',
    index = 0
  ): Promise<string | null> {
    return this.page.evaluate(
      ([slotType, idx]) => {
        const graph = window.app!.canvas.graph
        if (!graph || !('inputNode' in graph)) return null
        const slot = graph[`${slotType}s`].at(idx)
        if (!slot) return null
        return slot.label || slot.name
      },
      [type, index] as const
    )
  }

  async removeSlot(type: 'input' | 'output', slotName?: string): Promise<void> {
    if (type === 'input') {
      await this.rightClickInputSlot(slotName)
    } else {
      await this.rightClickOutputSlot(slotName)
    }
    await this.comfyPage.contextMenu.clickLitegraphMenuItem('Remove Slot')
    await this.comfyPage.contextMenu.waitForHidden()
  }

  /** Promoted-widget name order as the subgraph host node exposes it. */
  async getPromotedWidgetOrder(subgraphNodeId: string): Promise<string[]> {
    return this.page.evaluate((id) => {
      const node = window.app!.graph.nodes.find((n) => String(n.id) === id)
      return (node?.widgets ?? []).map((w) => w.name)
    }, subgraphNodeId)
  }

  async findSubgraphNodeId(): Promise<string> {
    const id = await this.page.evaluate(() => {
      const graph = window.app!.canvas.graph!
      const node = graph.nodes.find(
        (n) => typeof n.isSubgraphNode === 'function' && n.isSubgraphNode()
      )
      return node ? String(node.id) : null
    })
    if (!id) throw new Error('No subgraph node found in current graph')
    return id
  }

  /** Descends `levels` times, requiring exactly one subgraph node at each level. */
  async descendSubgraphs(levels: number): Promise<void> {
    for (let level = 0; level < levels; level++) {
      await expect.poll(() => this.countSubgraphNodes()).toBe(1)
      const parentGraphId = await this.getActiveGraphId()
      await this.enterSubgraphWithFallback(await this.findSubgraphNodeId())
      await expect.poll(() => this.getActiveGraphId()).not.toBe(parentGraphId)
    }
  }

  /** Number of subgraph host nodes in the graph currently shown on the canvas. */
  async countSubgraphNodes(): Promise<number> {
    return this.page.evaluate(
      () =>
        window.app!.canvas.graph!.nodes.filter((node) => node.isSubgraphNode())
          .length
    )
  }

  /**
   * Interior node and link counts of every subgraph definition, one row per
   * definition sorted by name, then node count, then link count. Definitions
   * sharing a name stay as separate rows, because `Convert to Subgraph` names
   * every new definition 'New Subgraph'.
   */
  async getDefinitionInventory(): Promise<SubgraphDefinitionInventory> {
    return this.page.evaluate(() =>
      [...window.app!.rootGraph.subgraphs.values()]
        .map((definition) => ({
          name: definition.name,
          nodes: definition.nodes.length,
          links: definition.links.size
        }))
        .sort(
          (a, b) =>
            a.name.localeCompare(b.name) ||
            a.nodes - b.nodes ||
            a.links - b.links
        )
    )
  }

  /** Same inventory, read back from a serialized workflow rather than live state. */
  async getSerializedDefinitionInventory(): Promise<SubgraphDefinitionInventory> {
    return this.page.evaluate(() =>
      (window.app!.rootGraph.asSerialisable().definitions?.subgraphs ?? [])
        .map((definition) => ({
          name: definition.name,
          nodes: definition.nodes?.length ?? 0,
          links: definition.links?.length ?? 0
        }))
        .sort(
          (a, b) =>
            a.name.localeCompare(b.name) ||
            a.nodes - b.nodes ||
            a.links - b.links
        )
    )
  }

  async getBoundaryLinkSnapshot() {
    return this.page.evaluate(() => {
      const graph = window.app!.graph
      const host = graph.nodes.find((node) => node.isSubgraphNode())
      if (!host) {
        return {
          rootLinks: ['no subgraph node'],
          incompatibleHostInputLinks: ['no subgraph node'],
          incompatibleHostOutputLinks: ['no subgraph node']
        }
      }

      const hostId = host.id
      function label(id: string | number) {
        return id === hostId ? 'HOST' : String(id)
      }

      const links = [...graph.links.values()]
      return {
        rootLinks: links
          .map(
            (link) =>
              `${label(link.origin_id)}:${link.origin_slot}->${label(link.target_id)}:${link.target_slot}`
          )
          .sort(),
        incompatibleHostInputLinks: links
          .filter((link) => link.target_id === host.id)
          .filter((link) => host.inputs[link.target_slot]?.type !== link.type)
          .map(
            (link) =>
              `${link.type} link landed on slot ${link.target_slot} typed ${host.inputs[link.target_slot]?.type}`
          ),
        incompatibleHostOutputLinks: links
          .filter((link) => link.origin_id === host.id)
          .filter((link) => host.outputs[link.origin_slot]?.type !== link.type)
          .map(
            (link) =>
              `${link.type} link left slot ${link.origin_slot} typed ${host.outputs[link.origin_slot]?.type}`
          )
      }
    })
  }

  async serializeAndReload(): Promise<void> {
    const serialized = await this.page.evaluate(() =>
      window.app!.graph.serialize()
    )
    await this.comfyPage.workflow.loadGraphData(serialized as ComfyWorkflowJSON)
  }

  async convertDefaultKSamplerToSubgraph(): Promise<NodeReference> {
    await this.comfyPage.workflow.loadWorkflow('default')
    const ksampler = await this.comfyPage.nodeOps.getNodeRefById('3')
    await ksampler.click('title')
    const subgraphNode = await ksampler.convertToSubgraph()
    return subgraphNode
  }

  async packAllInteriorNodes(hostNodeId: string): Promise<void> {
    await this.comfyPage.vueNodes.enterSubgraph(hostNodeId)
    await this.comfyPage.menu.topbar.setVueNodesEnabled(false)
    await this.comfyPage.canvas.dispatchEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0
    })
    await this.comfyPage.canvas.dispatchEvent('pointerup', {
      bubbles: true,
      cancelable: true,
      button: 0
    })
    await this.comfyPage.canvas.press('Control+a')
    await this.comfyPage.nextFrame()
    await this.page.evaluate(() => {
      const canvas = window.app!.canvas
      canvas.graph!.convertToSubgraph(canvas.selectedItems)
    })
    await this.comfyPage.nextFrame()
    await this.exitViaBreadcrumb()
    await this.comfyPage.canvas.dispatchEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0
    })
    await this.comfyPage.canvas.dispatchEvent('pointerup', {
      bubbles: true,
      cancelable: true,
      button: 0
    })
    await this.comfyPage.nextFrame()
  }
  async publishSubgraph(name: string = 'test blueprint') {
    await this.comfyPage.command.executeCommand('Comfy.PublishSubgraph', {
      name
    })
  }

  //Blueprints will show an overwrite confirmation dialogue if they have not
  //already been saved during the active session.
  //Forcibly reset this flag without an expensive reload operation.
  async setSaveUnpromptedOnActiveBlueprint() {
    await this.page.evaluate(() => {
      const { activeWorkflow } = window.app!.extensionManager.workflow
      ;(
        activeWorkflow as ComfyWorkflow & { hasPromptedSave: boolean }
      ).hasPromptedSave = false
    })
  }

  static getTextSlotPosition(page: Page, nodeId: string) {
    const localNodeId = toNodeId(nodeId)
    return page.evaluate((id) => {
      const node = window.app!.canvas.graph!.getNodeById(id)
      if (!node) return null

      const titleHeight = window.LiteGraph!.NODE_TITLE_HEIGHT

      for (const input of node.inputs) {
        if (!input.widget || input.type !== 'STRING') continue
        return {
          hasPos: !!input.pos,
          posY: input.pos?.[1] ?? null,
          widgetName: input.widget.name,
          titleHeight
        }
      }
      return null
    }, localNodeId)
  }

  static async expectWidgetBelowHeader(
    nodeLocator: Locator,
    widgetLocator: Locator
  ): Promise<void> {
    const headerBox = await nodeLocator
      .locator('[data-testid^="node-header-"]')
      .boundingBox()
    const widgetBox = await widgetLocator.boundingBox()
    if (!headerBox || !widgetBox)
      throw new Error('Header or widget bounding box not found')
    expect(widgetBox.y).toBeGreaterThan(headerBox.y + headerBox.height)
  }

  static collectConsoleWarnings(
    page: Page,
    patterns: string[] = [
      'No link found',
      'Failed to resolve legacy -1',
      'No inner link found'
    ]
  ): { warnings: string[]; dispose: () => void } {
    const warnings: string[] = []
    const handler = (msg: ConsoleMessage) => {
      const text = msg.text()
      if (patterns.some((p) => text.includes(p))) {
        warnings.push(text)
      }
    }
    page.on('console', handler)
    return { warnings, dispose: () => page.off('console', handler) }
  }
}
