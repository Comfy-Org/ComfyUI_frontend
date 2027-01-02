import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  PERSONAL_WORKSPACE_NAME,
  TEAM_WORKSPACE_NAME,
} from '@e2e/fixtures/data/workspaceSwitcher'
import { TestIds } from '@e2e/fixtures/selectors'
import { workspaceSwitcherTest as test } from '@e2e/fixtures/workspaceSwitcherFixture'
import { expect } from '@playwright/test'

async function gotoAndWaitThroughSwitch(comfyPage: ComfyPage, path: string) {
  const page = comfyPage.page
  await page.goto(new URL(path, comfyPage.url).toString())
  await page.waitForEvent('load', { timeout: 30_000 })
  await comfyPage.waitForAppReady()
}

test.describe('Cloud workspace deep link', { tag: '@cloud' }, () => {
  test('switches into the workspace the link names', async ({ comfyPage }) => {
    test.slow()
    const page = comfyPage.page

    await gotoAndWaitThroughSwitch(comfyPage, '/?workspace=ws-team')

    await page.getByRole('button', { name: 'Current user' }).click()
    await expect(page.getByTestId('workspace-switcher-trigger')).toContainText(
      TEAM_WORKSPACE_NAME,
    )
    expect(new URL(page.url()).searchParams.has('workspace')).toBe(false)
  })

  test.describe('non-member workspace', () => {
    test.use({ initialUrl: '/?workspace=ws-not-a-member' })

    test('stays on the active workspace and explains why', async ({
      comfyPage,
    }) => {
      const page = comfyPage.page

      await expect(
        comfyPage.toast.withText(`You're still in ${PERSONAL_WORKSPACE_NAME}`),
      ).toBeVisible()
      expect(new URL(page.url()).searchParams.has('workspace')).toBe(false)

      await page.getByRole('button', { name: 'Current user' }).click()
      await expect(
        page.getByTestId('workspace-switcher-trigger'),
      ).toContainText(PERSONAL_WORKSPACE_NAME)
    })
  })

  for (const { settings, outcome, settingsDialogs } of [
    { settings: 'plan-credits', outcome: 'keeps closed', settingsDialogs: 0 },
    { settings: 'account', outcome: 'still opens', settingsDialogs: 1 },
  ]) {
    test.describe(`non-member workspace with settings=${settings}`, () => {
      test.use({
        initialUrl: `/?workspace=ws-not-a-member&settings=${settings}`,
      })

      test(`${outcome} the ${settings} settings panel`, async ({
        comfyPage,
      }) => {
        const page = comfyPage.page

        await expect(
          comfyPage.toast.withText(
            `You're still in ${PERSONAL_WORKSPACE_NAME}`,
          ),
        ).toBeVisible()
        await expect
          .poll(() => new URL(page.url()).searchParams.has('settings'))
          .toBe(false)
        expect(new URL(page.url()).searchParams.has('workspace')).toBe(false)
        await expect(page.getByTestId(TestIds.dialogs.settings)).toHaveCount(
          settingsDialogs,
        )
      })
    })
  }

  test('stays on the active workspace and explains why for an invalid link', async ({
    comfyPage,
  }) => {
    const page = comfyPage.page

    await test.step('an invalid link switches nothing, so no second load event comes to wait for', async () => {
      await page.goto(
        new URL(
          '/?workspace=ws-team&workspace=ws-personal',
          comfyPage.url,
        ).toString(),
      )
      await comfyPage.waitForAppReady()
    })

    await expect(
      comfyPage.toast.withText(`You're still in ${PERSONAL_WORKSPACE_NAME}`),
    ).toBeVisible()
    expect(new URL(page.url()).searchParams.has('workspace')).toBe(false)
  })

  test('is unchanged with no workspace param', async ({ comfyPage }) => {
    const page = comfyPage.page

    await expect(comfyPage.toast.visibleToasts).toHaveCount(0)
    await page.getByRole('button', { name: 'Current user' }).click()
    await expect(page.getByTestId('workspace-switcher-trigger')).toContainText(
      PERSONAL_WORKSPACE_NAME,
    )
  })

  test('opens Settings on the requested workspace from a combined deep link', async ({
    comfyPage,
  }) => {
    test.slow()
    const page = comfyPage.page

    await gotoAndWaitThroughSwitch(
      comfyPage,
      '/?workspace=ws-team&settings=plan-credits',
    )

    const dialog = page.getByTestId(TestIds.dialogs.settings)
    await expect(dialog).toBeVisible({ timeout: 15_000 })
    const url = new URL(page.url())
    expect(url.searchParams.has('workspace')).toBe(false)
    expect(url.searchParams.has('settings')).toBe(false)

    await dialog.getByLabel('Close').click()
    await page.getByRole('button', { name: 'Current user' }).click()
    await expect(page.getByTestId('workspace-switcher-trigger')).toContainText(
      TEAM_WORKSPACE_NAME,
    )
  })
})
