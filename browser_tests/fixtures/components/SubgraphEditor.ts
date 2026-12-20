import type { Locator } from '@playwright/test'

import { comfyExpect as expect } from '@e2e/fixtures/utils/customMatchers'
import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import type { ComfyMenu } from '@e2e/fixtures/components/ComfyMenu'
import type { ContextMenu } from '@e2e/fixtures/components/ContextMenu'
import type { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { TestIds } from '@e2e/fixtures/selectors'
import { dragByIndex } from '@e2e/fixtures/utils/dragAndDrop'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import type { NodeReference } from '@e2e/fixtures/utils/litegraphUtils'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

type ComfyPageHost = ComfyPageCore & {
  readonly selectionToolbox: Locator
  readonly menu: ComfyMenu
  readonly contextMenu: ContextMenu
  readonly isVueNodes: boolean
  readonly vueNodes: VueNodeHelpers
}

export class SubgraphEditor {
  public readonly root: Locator
  public readonly promotionItems: Locator
  public readonly selectionToolboxButton: Locator

  constructor(protected readonly comfyPage: ComfyPageHost) {
    this.root = this.comfyPage.menu.propertiesPanel.root
    this.promotionItems = this.root.getByTestId(
      TestIds.subgraphEditor.widgetItem,
    )
    this.selectionToolboxButton = this.comfyPage.selectionToolbox.getByRole(
      'button',
      { name: 'Edit Subgraph Widgets' },
    )
  }

  async openFromSelectionToolbox(subgraphNode: Locator) {
    await new VueNodeFixture(subgraphNode).select()
    await this.selectionToolboxButton.click()
    await expect(this.root, 'Open Properties Panel').toBeVisible()
  }

  async ensureOpen(subgraphNode: Locator) {
    await new VueNodeFixture(subgraphNode).select()
    if (await this.root.isVisible()) return
    const menu = await this.comfyPage.contextMenu.openFor(subgraphNode)
    await menu.clickMenuItemExact('Edit Subgraph Widgets')
    await expect(this.root, 'Open Properties Panel').toBeVisible()
  }

  resolveItem(options: {
    nodeName?: string
    nodeId?: string
    widgetName: string
  }): Locator {
    const nodeItems =
      options.nodeId !== undefined
        ? this.comfyPage.page.locator(`[data-nodeid="${options.nodeId}"]`)
        : options.nodeName !== undefined
          ? this.promotionItems.filter({
              has: this.comfyPage.page
                .getByTestId(TestIds.subgraphEditor.nodeName)
                .filter({ hasText: options.nodeName }),
            })
          : this.promotionItems

    return nodeItems.filter({
      has: this.comfyPage.page
        .getByTestId(TestIds.subgraphEditor.widgetLabel)
        .filter({ hasText: options.widgetName }),
    })
  }

  getToggleButton(item: Locator) {
    return item.getByTestId(TestIds.subgraphEditor.widgetToggle)
  }

  async togglePromotionOnItem(item: Locator, toState?: boolean) {
    const toggleIcon = item.getByTestId(TestIds.subgraphEditor.iconEye)
    if (toState !== undefined) {
      const expectedIcon = `icon-[lucide--eye${toState ? '-off' : ''}]`
      await expect(toggleIcon).toContainClass(expectedIcon)
    }
    await toggleIcon.click()
  }

  async togglePromotion(
    subgraphNode: Locator,
    options: {
      nodeName?: string
      nodeId?: string
      widgetName: string
      toState?: boolean
    },
  ) {
    await this.ensureOpen(subgraphNode)

    const item = this.resolveItem(options)
    await this.togglePromotionOnItem(item, options.toState)
  }

  async promoteWidget(
    host: NodeReference,
    options: {
      nodeName?: string
      nodeId?: string
      widgetName: string
    },
  ): Promise<void> {
    await fitToViewInstant(this.comfyPage, { zoom: 1 })
    if (this.comfyPage.isVueNodes) {
      await this.ensureOpen(
        this.comfyPage.vueNodes.getNodeLocator(String(host.id)),
      )
    } else {
      await host.clickContextMenuOption('Edit Subgraph Widgets')
      await expect(this.root).toBeVisible()
    }
    await this.togglePromotionOnItem(this.resolveItem(options), true)
    await this.comfyPage.menu.propertiesPanel.toggleButton.click()
    await expect(this.root).toBeHidden()
    await fitToViewInstant(this.comfyPage, { zoom: 1 })
  }

  async dragItem(fromIndex: number, toIndex: number) {
    await dragByIndex(this.promotionItems, fromIndex, toIndex)
    await this.comfyPage.nextFrame()
  }
}
