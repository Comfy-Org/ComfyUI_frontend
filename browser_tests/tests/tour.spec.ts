import { expect, mergeTests } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { onboardingFixture } from '@e2e/fixtures/tourFixture'

import {
  COACH_IDS,
  TOUR_SEEN_SETTING,
} from '@/platform/onboarding/onboardingTours'

const test = mergeTests(comfyPageFixture, onboardingFixture)

test.describe('Onboarding coachmarks', { tag: '@ui' }, () => {
  test.describe('app-mode tour', () => {
    test.use({
      initialSettings: { [TOUR_SEEN_SETTING]: [] },
    })

    test('auto-opens on the welcome landing, focuses Start, and Skip dismisses it', async ({
      comfyPage,
      onboarding,
    }) => {
      await comfyPage.appMode.enterAppModeWithInputs([])
      const coach = onboarding

      await expect(coach.landing).toBeVisible()
      await expect(coach.landing.getByRole('heading')).toHaveText(
        'Welcome to Apps',
      )
      await expect(coach.landingStartButton).toBeFocused()

      await coach.landingSkipButton.click()
      await expect(coach.landing).toBeHidden()
      await expect.poll(() => coach.seen('appMode')).toBe(true)
    })

    test('Escape dismisses the welcome landing and marks it seen', async ({
      comfyPage,
      onboarding,
    }) => {
      await comfyPage.appMode.enterAppModeWithInputs([])
      const coach = onboarding
      await expect(coach.landing).toBeVisible()
      await expect(coach.landingStartButton).toBeFocused()

      await comfyPage.page.keyboard.press('Escape')
      await expect(coach.landing).toBeHidden()
      await expect.poll(() => coach.seen('appMode')).toBe(true)
    })

    test('ends the tour when the viewport narrows below desktop size', async ({
      comfyPage,
      onboarding,
    }) => {
      await comfyPage.appMode.enterAppModeWithInputs([])
      await expect(onboarding.landing).toBeVisible()

      await comfyPage.page.setViewportSize({ width: 500, height: 800 })

      await expect(onboarding.landing).toBeHidden()
      await expect.poll(() => onboarding.seen('appMode')).toBe(false)
    })
  })

  test.describe('coach anchors', () => {
    test('every registry id resolves to an element (drift guard)', async ({
      comfyPage,
      onboarding,
    }) => {
      const coach = onboarding
      await comfyPage.appMode.enterAppModeWithInputs([])
      for (const id of Object.values(COACH_IDS).filter(
        (id) => id !== COACH_IDS.assetsPanel,
      )) {
        await expect(coach.coachAnchor(id)).toBeVisible()
      }
      await comfyPage.menu.assetsTab.tabButton.click()
      await expect(coach.coachAnchor(COACH_IDS.assetsPanel)).toBeVisible()
    })
  })

  test.describe('spotlight focus', () => {
    test('focuses the primary action, traps Tab in the card, and re-focuses per step', async ({
      comfyPage,
      onboarding,
    }) => {
      const coach = onboarding
      await comfyPage.page.emulateMedia({ reducedMotion: 'reduce' })
      await comfyPage.appMode.enterAppModeWithInputs([])

      await coach.startTour('appMode')
      await expect(coach.landing).toBeVisible()
      await coach.landingStartButton.click()

      const step1 = coach.cardForStep(1)
      await expect(step1).toBeVisible()
      await expect(coach.cardNextButton).toBeFocused()

      const tabPressesExceedingCardControls = 4
      for (let i = 0; i < tabPressesExceedingCardControls; i++) {
        await comfyPage.page.keyboard.press('Tab')
        await expect(step1.locator(':focus')).toBeVisible()
      }
      await comfyPage.page.keyboard.press('Shift+Tab')
      await expect(step1.locator(':focus')).toBeVisible()

      await coach.cardNextButton.click()
      await expect(coach.cardForStep(2)).toBeVisible()
      await expect(coach.cardNextButton).toBeFocused()
    })
  })

  test.describe('reduced motion', () => {
    test('honours prefers-reduced-motion on every animated tour surface', async ({
      comfyPage,
      onboarding,
    }) => {
      const coach = onboarding
      await comfyPage.page.emulateMedia({ reducedMotion: 'reduce' })
      await comfyPage.appMode.enterAppModeWithInputs([])

      await coach.startTour('appMode')
      await expect(coach.landing).toBeVisible()
      await coach.landingStartButton.click()
      await expect(coach.cardForStep(1)).toBeVisible()

      for (const surface of [coach.spotlight, coach.card]) {
        const unguarded = await surface.evaluate((el) =>
          [...el.classList].filter(
            (name) =>
              name.includes('transition') && !name.startsWith('motion-safe:'),
          ),
        )
        expect(unguarded).toEqual([])
        await expect(surface).toHaveCSS('transition-duration', '0s')
      }
    })
  })

  test.describe('spotlight placement', () => {
    test('every spotlight card stays fully within the viewport and Done completes the tour', async ({
      comfyPage,
      onboarding,
    }) => {
      const coach = onboarding
      await comfyPage.page.emulateMedia({ reducedMotion: 'reduce' })
      await comfyPage.appMode.enterAppModeWithInputs([])

      await coach.startTour('appMode')
      await expect(coach.landing).toBeVisible()
      await coach.landingStartButton.click()

      for (const step of [1, 2, 3]) {
        const card = coach.cardForStep(step)
        await expect(card).toBeVisible()
        await expect(card).toBeInViewport({ ratio: 1 })
        await coach.cardNextButton.click()
      }

      await expect(coach.cardForStep(4)).toBeInViewport({ ratio: 1 })

      await coach.cardDoneButton.click()
      await expect(coach.card).toBeHidden()
      await expect.poll(() => coach.seen('appMode')).toBe(true)
    })
  })
})
