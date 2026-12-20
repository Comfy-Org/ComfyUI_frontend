import { expect } from '@playwright/test'

import {
  PLATFORM_FRAME_SIZE as SIZE,
  platformFrameTest as test,
} from '@e2e/fixtures/platformFrameFixture'

test.describe('Platform frame dialog size', { tag: '@cloud' }, () => {
  test.describe.configure({ timeout: 120_000 })

  test.describe('on a narrow screen', () => {
    test.use({ viewport: { width: 1024, height: 700 } })

    test('fills the screen less a 24px margin on every side', async ({
      platformFrame,
    }) => {
      await platformFrame.openBuildWizard()

      await expect
        .poll(() => platformFrame.dialogBox())
        .toEqual({
          x: SIZE.margin,
          y: SIZE.margin,
          width: 1024 - 2 * SIZE.margin,
          height: 700 - 2 * SIZE.margin,
        })
    })
  })

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
  ]) {
    test.describe(`on a ${viewport.width}x${viewport.height} laptop`, () => {
      test.use({ viewport })

      test('caps at 1120 wide and leaves 24px above and below', async ({
        platformFrame,
      }) => {
        await platformFrame.openBuildWizard()

        await expect
          .poll(() => platformFrame.dialogBox())
          .toEqual({
            x: (viewport.width - SIZE.maxWidth) / 2,
            y: SIZE.margin,
            width: SIZE.maxWidth,
            height: viewport.height - 2 * SIZE.margin,
          })
      })
    })
  }

  test.describe('on a large screen', () => {
    test.use({ viewport: { width: 1920, height: 1200 } })

    test('caps at 1120 by 1024, centred', async ({ platformFrame }) => {
      await platformFrame.openBuildWizard()

      await expect
        .poll(() => platformFrame.dialogBox())
        .toEqual({
          x: (1920 - SIZE.maxWidth) / 2,
          y: (1200 - SIZE.maxHeight) / 2,
          width: SIZE.maxWidth,
          height: SIZE.maxHeight,
        })
    })
  })

  test.describe('for the pre-install screen', () => {
    test.use({ viewport: { width: 1440, height: 900 } })

    test('opens 720 wide at its smallest until Platform asks for a height', async ({
      platformFrame,
    }) => {
      await platformFrame.openPreinstall()

      await expect
        .poll(() => platformFrame.dialogBox())
        .toMatchObject({
          width: SIZE.preinstallWidth,
          height: SIZE.preinstallOpeningHeight,
        })
    })

    test('grows to the list, up to 520 tall', async ({ platformFrame }) => {
      await platformFrame.openPreinstall()
      await platformFrame.askForHeight(760)

      await expect
        .poll(() => platformFrame.dialogBox())
        .toMatchObject({
          width: SIZE.preinstallWidth,
          height: SIZE.preinstallMaxHeight,
        })
    })
  })

  test.describe('for the Review and update step', () => {
    const REVIEW_HEIGHT = 786

    test.describe('on a 1440x1072 screen', () => {
      test.use({ viewport: { width: 1440, height: 1072 } })

      test('fits the height Platform asks for, centred, at full width', async ({
        platformFrame,
      }) => {
        await platformFrame.openReviewAndUpdate()
        await platformFrame.askForHeight(REVIEW_HEIGHT)

        await expect
          .poll(() => platformFrame.dialogBox())
          .toEqual({
            x: (1440 - SIZE.maxWidth) / 2,
            y: (1072 - REVIEW_HEIGHT) / 2,
            width: SIZE.maxWidth,
            height: REVIEW_HEIGHT,
          })
      })

      test('goes back to the full frame once Platform clears the height', async ({
        platformFrame,
      }) => {
        await platformFrame.openReviewAndUpdate()
        await platformFrame.askForHeight(REVIEW_HEIGHT)
        await expect
          .poll(async () => (await platformFrame.dialogBox())?.height)
          .toBe(REVIEW_HEIGHT)

        await platformFrame.askForHeight(null)

        await expect
          .poll(async () => (await platformFrame.dialogBox())?.height)
          .toBe(SIZE.maxHeight)
      })
    })

    test.describe('on a 1280x800 laptop', () => {
      test.use({ viewport: { width: 1280, height: 800 } })

      test('stays inside the 24px margin when the step is taller than the screen', async ({
        platformFrame,
      }) => {
        await platformFrame.openReviewAndUpdate()
        await platformFrame.askForHeight(REVIEW_HEIGHT)

        await expect
          .poll(() => platformFrame.dialogBox())
          .toEqual({
            x: (1280 - SIZE.maxWidth) / 2,
            y: SIZE.margin,
            width: SIZE.maxWidth,
            height: 800 - 2 * SIZE.margin,
          })
      })
    })
  })

  test.describe('for the build limit screen', () => {
    const LIMIT_HEIGHT = 546

    test.describe('on a 1440x1072 screen', () => {
      test.use({ viewport: { width: 1440, height: 1072 } })

      test('goes 720 wide and fits the height Platform asks for, centred', async ({
        platformFrame,
      }) => {
        await platformFrame.openBuildWizard()
        await platformFrame.showLimit(true)
        await platformFrame.askForHeight(LIMIT_HEIGHT)

        await expect
          .poll(() => platformFrame.dialogBox())
          .toEqual({
            x: (1440 - SIZE.preinstallWidth) / 2,
            y: (1072 - LIMIT_HEIGHT) / 2,
            width: SIZE.preinstallWidth,
            height: LIMIT_HEIGHT,
          })
      })

      test('fits the versions list, taller than the pre-install cap', async ({
        platformFrame,
      }) => {
        const versionsHeight = 786
        await platformFrame.openBuildWizard()
        await platformFrame.showLimit(true)
        await platformFrame.askForHeight(versionsHeight)

        await expect
          .poll(() => platformFrame.dialogBox())
          .toMatchObject({
            width: SIZE.preinstallWidth,
            height: versionsHeight,
          })
      })

      test('goes back to the full frame once the limit screen goes', async ({
        platformFrame,
      }) => {
        await platformFrame.openBuildWizard()
        await platformFrame.showLimit(true)
        await platformFrame.askForHeight(LIMIT_HEIGHT)
        await expect
          .poll(async () => (await platformFrame.dialogBox())?.width)
          .toBe(SIZE.preinstallWidth)

        await platformFrame.showLimit(false)
        await platformFrame.askForHeight(null)

        await expect
          .poll(() => platformFrame.dialogBox())
          .toMatchObject({
            width: SIZE.maxWidth,
            height: SIZE.maxHeight,
          })
      })
    })
  })
})
