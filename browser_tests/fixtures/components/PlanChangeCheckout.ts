import type { Locator, Page } from '@playwright/test'

import { APP_URL } from '@e2e/fixtures/utils/cloudAppSetup'

export class PlanChangeCheckout {
  readonly pricingHeading: Locator
  readonly confirmHeading: Locator
  readonly confirmButton: Locator
  readonly successHeading: Locator

  constructor(private readonly page: Page) {
    this.pricingHeading = page.getByRole('heading', { name: 'Choose a Plan' })
    this.confirmHeading = page.getByRole('heading', {
      name: 'Confirm your upgrade',
    })
    this.confirmButton = page.getByRole('button', { name: 'Confirm upgrade' })
    this.successHeading = page.getByRole('heading', { name: "You're all set" })
  }

  async openCreatorAnnualUpgrade(): Promise<void> {
    await this.page.goto(`${APP_URL}/?pricing=creator&cycle=yearly`)
  }
}
