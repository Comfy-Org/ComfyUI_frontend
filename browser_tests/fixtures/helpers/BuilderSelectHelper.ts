import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import type { CanvasHelper } from '@e2e/fixtures/helpers/CanvasHelper'
import type { NodeOperationsHelper } from '@e2e/fixtures/helpers/NodeOperationsHelper'
import type { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { TestIds } from '@e2e/fixtures/selectors'
import { dragByIndex } from '@e2e/fixtures/utils/dragAndDrop'

type ComfyPageHost = ComfyPageCore & {
  readonly vueNodes: VueNodeHelpers
  readonly nodeOps: NodeOperationsHelper
  readonly canvasOps: CanvasHelper
}

export class BuilderSelectHelper {
  /** All IoItem locators in the current step sidebar. */
  public readonly inputItems: Locator
  /** All IoItem title locators in the inputs step sidebar. */
  public readonly inputItemTitles: Locator
  /** All widget label locators in the preview/arrange sidebar. */
  public readonly previewWidgetLabels: Locator

  constructor(private readonly comfyPage: ComfyPageHost) {
    this.inputItems = this.page.getByTestId(TestIds.builder.ioItem)
    this.inputItemTitles = this.page.getByTestId(TestIds.builder.ioItemTitle)
    this.previewWidgetLabels = this.page.getByTestId(
      TestIds.builder.widgetLabel,
    )
  }

  private get page(): Page {
    return this.comfyPage.page
  }

  /**
   * Get the actions menu trigger for a builder IoItem (input-select sidebar).
   * @param title The widget title shown in the IoItem.
   */
  getInputItemMenu(title: string): Locator {
    return this.inputItems
      .filter({
        has: this.inputItemTitles.getByText(title, { exact: true }),
      })
      .getByTestId(TestIds.builder.widgetActionsMenu)
  }

  /**
   * Get the actions menu trigger for a widget in the preview/arrange sidebar.
   * @param ariaLabel The aria-label on the widget row, e.g. "seed — KSampler".
   */
  getPreviewWidgetMenu(ariaLabel: string): Locator {
    return this.page
      .getByLabel(ariaLabel, { exact: true })
      .getByTestId(TestIds.builder.widgetActionsMenu)
  }

  /** Delete a builder input via its actions menu. */
  async deleteInput(title: string) {
    const menu = this.getInputItemMenu(title)
    await menu.click()
    await this.page
      .getByRole('menuitem', { name: 'Delete', exact: true })
      .click()
    await this.comfyPage.nextFrame()
  }

  /**
   * Rename a builder IoItem via the popover menu "Rename" action.
   * @param title The current widget title shown in the IoItem.
   * @param newName The new name to assign.
   */
  async renameInputViaMenu(title: string, newName: string) {
    const menu = this.getInputItemMenu(title)
    await menu.click()
    await this.page
      .getByRole('menuitem', { name: 'Rename', exact: true })
      .click()

    const input = this.page
      .getByRole('textbox')
      .and(this.page.getByTestId(TestIds.builder.ioItemTitle))
    await expect(input).toBeFocused()
    await input.fill(newName)
    await this.page.keyboard.press('Enter')
    await this.comfyPage.nextFrame()
  }

  /**
   * Rename a builder IoItem by double-clicking its title for inline editing.
   * @param title The current widget title shown in the IoItem.
   * @param newName The new name to assign.
   */
  async renameInput(title: string, newName: string) {
    const titleEl = this.page
      .getByTestId(TestIds.builder.ioItemTitle)
      .getByText(title, { exact: true })
    await titleEl.dblclick()

    const input = this.page
      .getByRole('textbox')
      .and(this.page.getByTestId(TestIds.builder.ioItemTitle))
    await input.fill(newName)
    await this.page.keyboard.press('Enter')
    await this.comfyPage.nextFrame()
  }

  /**
   * Rename a widget via its actions popover (works in preview and app mode).
   * @param popoverTrigger The button that opens the widget's actions popover.
   * @param newName The new name to assign.
   */
  async renameWidget(popoverTrigger: Locator, newName: string) {
    await popoverTrigger.click()
    await this.page
      .getByRole('menuitem', { name: 'Rename', exact: true })
      .click()

    const dialogInput = this.page.getByRole('dialog').getByRole('textbox')
    await expect(dialogInput).toBeFocused()
    await dialogInput.fill(newName)
    await this.page.keyboard.press('Enter')
    await dialogInput.waitFor({ state: 'hidden' })
    await this.comfyPage.nextFrame()
  }

  async selectInputWidget(nodeTitle: string, widgetName: string) {
    await this.comfyPage.canvasOps.setScale(1)
    const nodeRefs = await this.comfyPage.nodeOps.getNodeRefsByTitle(nodeTitle)
    if (nodeRefs.length === 0) throw new Error(`Node ${nodeTitle} not found`)
    const nodeRef = nodeRefs[0]
    await nodeRef.centerOnNode()
    const widgetLocator = this.comfyPage.vueNodes
      .getNodeLocator(String(nodeRef.id))
      .locator(`[data-widget-name=${JSON.stringify(widgetName)}]`)
    await expect(widgetLocator).toBeVisible()
    const box = (await widgetLocator.boundingBox())!
    await this.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await this.comfyPage.nextFrame()
  }

  /**
   * Get the subtitle locator for a builder IoItem by its title text.
   * Useful for asserting "Widget not visible" on disconnected inputs.
   */
  getInputItemSubtitle(title: string): Locator {
    return this.inputItems
      .filter({
        has: this.inputItemTitles.getByText(title, { exact: true }),
      })
      .getByTestId(TestIds.builder.ioItemSubtitle)
  }

  /**
   * Drag an IoItem from one index to another in the inputs step.
   * Items are identified by their 0-based position among visible IoItems.
   */
  async dragInputItem(fromIndex: number, toIndex: number) {
    await dragByIndex(this.inputItems, fromIndex, toIndex)
    await this.comfyPage.nextFrame()
  }

  /**
   * Drag a widget item from one index to another in the preview/arrange step.
   */
  async dragPreviewItem(fromIndex: number, toIndex: number) {
    const items = this.page.getByTestId(TestIds.builder.widgetItem)
    await dragByIndex(items, fromIndex, toIndex)
    await this.comfyPage.nextFrame()
  }

  /**
   * Click an output node on the canvas to select it as a builder output.
   * @param nodeTitle The displayed title of the output node.
   */
  async selectOutputNode(nodeTitle: string) {
    await this.comfyPage.canvasOps.setScale(1)
    const nodeRefs = await this.comfyPage.nodeOps.getNodeRefsByTitle(nodeTitle)
    if (nodeRefs.length === 0) throw new Error(`Node ${nodeTitle} not found`)
    const nodeRef = nodeRefs[0]
    await nodeRef.centerOnNode()
    const nodeLocator = this.comfyPage.vueNodes.getNodeLocator(
      String(nodeRef.id),
    )
    // oxlint-disable-next-line playwright/no-force-option -- Node container has conditional pointer-events:none that blocks actionability
    await nodeLocator.click({ force: true })
    await this.comfyPage.nextFrame()
  }
}
