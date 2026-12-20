import type { Locator, Page } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'

export class WorkflowActionsDropdown {
  public readonly viewModeToggle: Locator
  public readonly trigger: Locator
  public readonly enterAppModeSegment: Locator
  public readonly enterGraphSegment: Locator
  public readonly menu: Locator

  constructor(page: Page) {
    this.viewModeToggle = page.getByTestId(
      TestIds.workflowActions.viewModeToggle,
    )
    this.trigger = this.triggerIn(this.viewModeToggle)
    this.enterAppModeSegment = this.viewModeToggle.getByRole('button', {
      name: 'Enter app mode',
    })
    this.enterGraphSegment = this.viewModeToggle.getByRole('button', {
      name: 'Enter node graph',
    })
    this.menu = page.getByRole('menu', { name: 'Workflow actions' })
  }

  triggerIn(host: Locator): Locator {
    return host.getByRole('button', { name: 'Workflow actions' })
  }
}
