import { Topbar } from '@e2e/fixtures/components/Topbar'
import type { ToastHelper } from '@e2e/fixtures/helpers/ToastHelper'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

/** Drives Export (Workflow Image) through its filename dialog and records downloads. */
export class WorkflowImageExportHelper {
  readonly downloads: string[] = []
  private readonly topbar: Topbar

  constructor(
    page: Page,
    private readonly toast: ToastHelper,
  ) {
    this.topbar = new Topbar(page)
    page.on('download', (file) => this.downloads.push(file.suggestedFilename()))
  }

  async enterFilename(filename: string) {
    await this.topbar.fillSaveDialog(filename, 'Export (Workflow Image)')
  }

  /** Confirms the filename and asserts the export was canceled with nothing downloaded. */
  async confirmAndExpectWorkflowChangedCancel() {
    await this.topbar.getSaveDialog().press('Enter')
    await expect
      .soft(
        this.toast.withText(
          enMessages.workflowService.imageExportWorkflowChanged,
        ),
      )
      .toBeVisible()
    expect(this.downloads).toEqual([])
  }
}
