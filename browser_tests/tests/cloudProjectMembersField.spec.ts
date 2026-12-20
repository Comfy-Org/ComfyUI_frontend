import type { Locator } from '@playwright/test'
import { expect } from '@playwright/test'

import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { PROJECTS_AVAILABLE } from '@e2e/fixtures/data/cloudProjects'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

async function measureMembersInput(dialog: Locator) {
  return dialog.evaluate((el) => {
    const chips = [...el.querySelectorAll('[data-pending-id]')]
    const input = el.querySelector<HTMLInputElement>('input[role="combobox"]')
    if (!input) throw new Error('Missing member search input')
    const chipRects = chips.map((chip) => chip.getBoundingClientRect())
    const inputRect = input.getBoundingClientRect()
    const inputPaddingLeft = Number.parseFloat(
      getComputedStyle(input).paddingLeft,
    )
    const chipGap =
      chipRects.length >= 2 ? chipRects[1].left - chipRects[0].right : null
    const lastChip = chipRects.at(-1)
    const caretGapFromLastChip = lastChip
      ? inputRect.left + inputPaddingLeft - lastChip.right
      : null
    const topDelta = lastChip ? Math.abs(inputRect.top - lastChip.top) : null
    const bottomDelta = lastChip
      ? Math.abs(inputRect.bottom - lastChip.bottom)
      : null
    return {
      chipCount: chips.length,
      chipGap,
      inputPaddingLeft,
      caretGapFromLastChip,
      topDelta,
      bottomDelta,
    }
  })
}

function expectInlineAfterLastChip(
  metrics: Awaited<ReturnType<typeof measureMembersInput>>,
) {
  expect(metrics.inputPaddingLeft).toBe(0)
  expect(metrics.caretGapFromLastChip).toBeGreaterThanOrEqual(0)
  expect(metrics.caretGapFromLastChip).toBeLessThanOrEqual(8)
  expect(metrics.topDelta).not.toBeNull()
  expect(metrics.bottomDelta).not.toBeNull()
  expect(metrics.topDelta!).toBeLessThanOrEqual(6)
  expect(metrics.bottomDelta!).toBeLessThanOrEqual(6)
}

test.describe('Cloud project members field', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await new CloudWorkspaceMockHelper(page).setup()
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_AVAILABLE)),
    )
  })

  test('keeps the search input right after the last chip when adding and removing members', async ({
    page,
  }) => {
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await page.getByRole('button', { name: 'Current user' }).click()
    await page
      .getByTestId('current-user-popover')
      .getByRole('button', { name: 'New project', exact: true })
      .click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    const searchInput = dialog.getByRole('combobox', {
      name: 'Search workspace members',
    })

    const emptyMetrics = await measureMembersInput(dialog)
    expect(emptyMetrics.inputPaddingLeft).toBeGreaterThanOrEqual(24)

    await searchInput.click()
    await searchInput.fill('Liz')
    await page.getByRole('option', { name: 'Liz' }).click()

    const oneChipMetrics = await measureMembersInput(dialog)
    expect(oneChipMetrics.chipCount).toBe(1)

    await searchInput.fill('Jane')
    await page.getByRole('option', { name: 'Jane' }).click()

    const twoChipMetrics = await measureMembersInput(dialog)
    expect(twoChipMetrics.chipCount).toBe(2)

    expectInlineAfterLastChip(oneChipMetrics)

    expectInlineAfterLastChip(twoChipMetrics)
    expect(twoChipMetrics.chipGap).not.toBeNull()
    expect(
      Math.abs(twoChipMetrics.caretGapFromLastChip! - twoChipMetrics.chipGap!),
    ).toBeLessThanOrEqual(2)

    await dialog.getByRole('button', { name: 'Remove Jane' }).click()

    const afterRemoveOneMetrics = await measureMembersInput(dialog)
    expect(afterRemoveOneMetrics.chipCount).toBe(1)
    expectInlineAfterLastChip(afterRemoveOneMetrics)

    await dialog.getByRole('button', { name: 'Remove Liz' }).click()

    const afterRemoveAllMetrics = await measureMembersInput(dialog)
    expect(afterRemoveAllMetrics.chipCount).toBe(0)
    expect(afterRemoveAllMetrics.inputPaddingLeft).toBeGreaterThanOrEqual(24)
  })
})
