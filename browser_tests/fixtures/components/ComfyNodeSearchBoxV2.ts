import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import type { RootCategoryId } from '@/components/searchbox/v2/rootCategories'
import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import type { CommandHelper } from '@e2e/fixtures/helpers/CommandHelper'
import type { WorkflowHelper } from '@e2e/fixtures/helpers/WorkflowHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import type { Position } from '@e2e/fixtures/types'

type ComfyPageHost = ComfyPageCore & {
  readonly command: CommandHelper
  readonly workflow: WorkflowHelper
}

const { searchBoxV2 } = TestIds

export class ComfyNodeSearchBoxV2 {
  readonly dialog: Locator
  readonly input: Locator
  readonly filterSearch: Locator
  readonly results: Locator
  readonly filterOptions: Locator
  readonly filterChips: Locator
  readonly noResults: Locator
  readonly nodeIdBadge: Locator
  readonly sidebarToggle: Locator
  readonly sidebarBackdrop: Locator
  readonly filterChipsScroll: Locator

  constructor(private comfyPage: ComfyPageHost) {
    const page = comfyPage.page
    this.dialog = page.getByRole('search')
    this.input = this.dialog.getByRole('combobox')
    const filterPopover = page.getByTestId(searchBoxV2.typeFilterPopover)
    this.filterSearch = filterPopover.getByRole('textbox', {
      name: 'Search'
    })
    this.results = this.dialog.getByTestId(searchBoxV2.resultItem)
    this.filterOptions = filterPopover.getByTestId(searchBoxV2.filterOption)
    this.filterChips = this.dialog.getByTestId(searchBoxV2.filterChip)
    this.noResults = this.dialog.getByTestId(searchBoxV2.noResults)
    this.nodeIdBadge = this.dialog.getByTestId(searchBoxV2.nodeIdBadge)
    this.sidebarToggle = this.dialog.getByTestId(searchBoxV2.sidebarToggle)
    this.sidebarBackdrop = this.dialog.getByTestId(searchBoxV2.sidebarBackdrop)
    this.filterChipsScroll = this.dialog.getByTestId(
      searchBoxV2.filterChipsScroll
    )
  }

  /** Sidebar category tree button (e.g. `sampling`, `sampling/custom_sampling`). */
  categoryButton(categoryId: string): Locator {
    return this.dialog.getByTestId(searchBoxV2.category(categoryId))
  }

  /** Top filter-bar root category chip (e.g. `comfy`, `essentials`). */
  rootCategoryButton(id: RootCategoryId): Locator {
    return this.dialog.getByTestId(searchBoxV2.rootCategory(id))
  }

  /** Top filter-bar input/output type popover trigger. */
  typeFilterButton(key: 'input' | 'output'): Locator {
    return this.dialog.getByTestId(searchBoxV2.typeFilter(key))
  }

  async getOptionCount(): Promise<number> {
    return this.results.evaluateAll((mountedOptions) =>
      Number(mountedOptions[0]?.getAttribute('aria-setsize') ?? 0)
    )
  }

  async applyTypeFilter(
    key: 'input' | 'output',
    typeName: string
  ): Promise<void> {
    const trigger = this.typeFilterButton(key)
    await trigger.click()
    await this.filterOptions.first().waitFor({ state: 'visible' })
    await this.filterSearch.fill(typeName)
    await this.filterOptions.filter({ hasText: typeName }).first().click()
    // The popover does not auto-close on selection — toggle the trigger.
    await trigger.click()
    await this.filterOptions.first().waitFor({ state: 'hidden' })
  }

  async removeFilterChip(index = 0): Promise<void> {
    await this.filterChips
      .nth(index)
      .getByTestId(searchBoxV2.chipDelete)
      .click()
  }

  async toggle(): Promise<void> {
    await this.comfyPage.command.executeCommand('Workspace.SearchBox.Toggle')
  }

  async open(): Promise<void> {
    if (await this.input.isVisible()) return
    await this.toggle()
    await this.input.waitFor({ state: 'visible' })
  }

  async openByDoubleClickCanvas(position?: Position) {
    const { x, y } = position ?? { x: 200, y: 200 }
    // Use page.mouse.dblclick (not canvas.dblclick) so the z-999 Vue overlay
    // does not intercept; coords target a viewport spot that is on the canvas
    // and clear of both the side toolbar and any default-graph nodes.
    await this.comfyPage.page.mouse.dblclick(x, y, { delay: 5 })
  }

  async addNode(query: string, options: { position?: Position } = {}) {
    const position = options.position ?? { x: 200, y: 200 }
    await this.openByDoubleClickCanvas(position)
    await this.input.fill(query)
    await expect(this.results.first()).toContainText(query)
    await this.comfyPage.page.keyboard.press('Enter')
    await this.waitForClosed()
    await this.comfyPage.page.mouse.click(position.x, position.y)
  }

  /** Close with Escape and wait until the canvas receives pointer input again. */
  async dismiss(): Promise<void> {
    await this.comfyPage.page.keyboard.press('Escape')
    await this.waitForClosed()
  }

  /**
   * The dialog overlay fades out after the dialog itself is hidden and keeps
   * intercepting pointer events until it is removed.
   */
  private async waitForClosed(): Promise<void> {
    await expect(this.dialog).toBeHidden()
    await expect(this.comfyPage.page.getByTestId('dialog-overlay')).toHaveCount(
      0
    )
  }

  /** {@link addNode}, returning the id the graph gave the added node. */
  async addNodeAndGetId(
    query: string,
    options: { position?: Position } = {}
  ): Promise<string> {
    const before = new Set(await this.comfyPage.workflow.getGraphNodeIds())
    await this.addNode(query, options)
    await expect
      .poll(async () =>
        (await this.comfyPage.workflow.getGraphNodeIds()).filter(
          (id) => !before.has(id)
        )
      )
      .toHaveLength(1)
    const after = await this.comfyPage.workflow.getGraphNodeIds()
    const [added] = after.filter((id) => !before.has(id))
    if (!added) throw new Error(`${query}: the search box add produced no node`)
    return added
  }
}
