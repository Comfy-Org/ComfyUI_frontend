import type { Locator, Page } from '@playwright/test'

import { TOUR_SEEN_SETTING } from '@/platform/onboarding/onboardingTours'

export type CoachTour = 'appMode'

const TOUR_REPLAY_BUTTONS: Record<CoachTour, string> = {
  appMode: 'Take a tour of App Mode'
}

export class OnboardingCoachmarks {
  public readonly landing: Locator
  public readonly landingStartButton: Locator
  public readonly landingSkipButton: Locator
  public readonly spotlight: Locator
  public readonly card: Locator
  public readonly cardNextButton: Locator
  public readonly cardDoneButton: Locator

  constructor(public readonly page: Page) {
    this.landing = page.getByTestId('coach-landing')
    this.landingStartButton = this.landing.getByRole('button', {
      name: 'Start tutorial'
    })
    this.landingSkipButton = this.landing.getByRole('button', {
      name: 'Skip',
      exact: true
    })
    this.spotlight = page.getByTestId('coach-spotlight')
    this.card = page.getByRole('dialog').filter({ hasText: /Step \d+ of \d+/ })
    this.cardNextButton = this.card.getByRole('button', { name: 'Next' })
    this.cardDoneButton = this.card.getByRole('button', { name: 'Done' })
  }

  replayButton(tour: CoachTour): Locator {
    return this.page.getByRole('button', { name: TOUR_REPLAY_BUTTONS[tour] })
  }

  cardForStep(step: number): Locator {
    return this.card.filter({ hasText: new RegExp(`Step ${step} of `) })
  }

  async startTour(tour: CoachTour) {
    await this.clearPreseededSeenFlag()
    await this.replayButton(tour).click()
  }

  private async clearPreseededSeenFlag() {
    await this.page.evaluate(
      async (key) => window.app!.extensionManager.setting.set(key, []),
      TOUR_SEEN_SETTING
    )
  }

  coachAnchor(id: string): Locator {
    return this.page.locator(`[data-coach-id="${id}"]`)
  }

  async seen(tour: CoachTour): Promise<boolean> {
    const seen = await this.page.evaluate(
      async (key) =>
        (await window.app!.extensionManager.setting.get(key)) as
          | string[]
          | undefined,
      TOUR_SEEN_SETTING
    )
    return !!seen?.includes(tour)
  }
}
