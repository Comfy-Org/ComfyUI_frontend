import type { Locator, Page } from '@playwright/test'

export class AssetDetailsModal {
  public readonly root: Locator
  public readonly generationDetails: Locator
  public readonly sources: Locator
  public readonly openedFiles: Locator
  public readonly backButton: Locator
  public readonly tryAgainButton: Locator
  public readonly exportHistoryButton: Locator
  public readonly exportDialog: Locator
  public readonly confirmExportButton: Locator

  constructor(page: Page) {
    this.root = page.getByTestId('asset-details-modal')
    this.generationDetails = this.root.getByRole('region', {
      name: 'Generation details',
    })
    this.sources = this.root.getByRole('region', { name: 'Sources' })
    this.openedFiles = this.root.getByRole('navigation', {
      name: 'Files you opened',
    })
    this.backButton = this.openedFiles.getByRole('button', {
      name: 'Back',
      exact: true,
    })
    this.tryAgainButton = this.root.getByRole('button', { name: 'Try again' })
    this.exportHistoryButton = this.root.getByRole('button', {
      name: 'Export history',
    })
    this.exportDialog = page.getByRole('dialog', { name: 'Export history' })
    this.confirmExportButton = this.exportDialog.getByRole('button', {
      name: 'Export history',
    })
  }

  fileTitle(name: string): Locator {
    return this.root.getByRole('heading', { name, exact: true })
  }

  sourceFile(name: string): Locator {
    return this.sources.getByRole('button', { name })
  }
}
