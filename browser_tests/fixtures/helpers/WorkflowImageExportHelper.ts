import { Topbar } from '@e2e/fixtures/components/Topbar'
import type { ToastHelper } from '@e2e/fixtures/helpers/ToastHelper'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const COMMAND_ID = 'Comfy.ExportWorkflowImage'
const STATE_ATTRIBUTE = 'data-workflow-image-export'
const STARTED_ATTRIBUTE = 'data-workflow-image-downloads'

/**
 * Drives Export (Workflow Image) through its filename dialog and records downloads.
 *
 * Downloads are recorded twice: when the page starts one (a click on a
 * `download` link, synchronous with the export) and when the browser reports
 * it. Assertions wait for the export command to settle first, so an export
 * that warns and then keeps rendering cannot pass before its download starts.
 */
export class WorkflowImageExportHelper {
  readonly downloads: string[] = []
  private readonly topbar: Topbar

  constructor(
    private readonly page: Page,
    private readonly toast: ToastHelper,
  ) {
    this.topbar = new Topbar(page)
    page.on('download', (file) => this.downloads.push(file.suggestedFilename()))
  }

  async enterFilename(filename: string) {
    await this.observeExport()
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
    await expect(this.page.locator('body')).toHaveAttribute(
      STATE_ATTRIBUTE,
      'settled',
    )
    await this.expectNoDownloads()
  }

  /** Asserts no download was started or reported since the helper was created. */
  async expectNoDownloads() {
    const started = await this.page.evaluate(
      (attribute) => document.body.getAttribute(attribute),
      STARTED_ATTRIBUTE,
    )
    expect(started ? started.split('\n') : []).toEqual([])
    expect(this.downloads).toEqual([])
  }

  private async observeExport() {
    await this.page.evaluate(
      ({ commandId, stateAttribute, startedAttribute }) => {
        const body = document.body
        if (body.hasAttribute(stateAttribute)) return
        const command = window.app?.extensionManager.command.commands.find(
          ({ id }) => id === commandId,
        )
        if (!command) throw new Error(`Command not found: ${commandId}`)
        const run = command.function
        body.setAttribute(stateAttribute, 'idle')
        command.function = async (metadata) => {
          body.setAttribute(stateAttribute, 'running')
          try {
            return await run(metadata)
          } finally {
            body.setAttribute(stateAttribute, 'settled')
          }
        }
        window.addEventListener(
          'click',
          (event) => {
            const link = event.target
            if (!(link instanceof HTMLAnchorElement) || !link.download) return
            const started = body.getAttribute(startedAttribute)
            body.setAttribute(
              startedAttribute,
              started ? `${started}\n${link.download}` : link.download,
            )
          },
          { capture: true },
        )
      },
      {
        commandId: COMMAND_ID,
        stateAttribute: STATE_ATTRIBUTE,
        startedAttribute: STARTED_ATTRIBUTE,
      },
    )
  }
}
