import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import type { APIRequestContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
const PAGE_NAME = 'AI assistants (MCP)'

async function openSettings(
  page: Page,
  request: APIRequestContext,
  mcpSettingsEnabled: boolean,
) {
  await mockCloudBoot(page, {
    features: { mcp_settings_enabled: mcpSettingsEnabled },
    settings: { 'Comfy.TutorialCompleted': true },
  })
  await bootCloud(page)
  await page.goto(APP_URL)
  await waitForCloudApp(page)

  const dialog = new ComfyPage(page, request).settingDialog
  await dialog.open()
  return dialog
}

test.describe('Cloud AI assistants (MCP) settings', { tag: '@cloud' }, () => {
  test('is found by an assistant name and shows its setup', async ({
    page,
    request,
  }) => {
    const dialog = await openSettings(page, request, true)

    await dialog.searchBox.fill('claude')

    const content = dialog.contentArea
    await expect(
      content.getByRole('heading', { name: 'Connect Comfy to Claude' }),
    ).toBeVisible()
    await expect(
      content.getByRole('link', { name: 'Add to Claude' }),
    ).toHaveAttribute(
      'href',
      /connectorUrl=https%3A%2F%2Fcloud\.comfy\.org%2Fmcp/,
    )
    await expect(
      content
        .getByRole('list', { name: 'Or do it by hand' })
        .getByRole('listitem'),
    ).toHaveCount(4)
  })

  test('is found by searching grok and gives Claude Code one command per step', async ({
    page,
    request,
  }) => {
    const dialog = await openSettings(page, request, true)
    await dialog.searchBox.fill('grok')

    const content = dialog.contentArea
    await expect(
      content.getByRole('heading', { name: 'AI assistants (MCP)' }),
    ).toBeVisible()
    await content.getByRole('button', { name: 'Claude Code' }).click()

    const steps = content
      .getByRole('list', { name: 'Steps' })
      .getByRole('listitem')
    await expect(steps).toHaveCount(4)
    await expect(steps.nth(0).locator('pre')).toHaveText(
      '/plugin marketplace add Comfy-Org/comfy-skills',
    )
    await expect(steps.nth(1).locator('pre')).toHaveText(
      '/plugin install comfy-cloud@comfy-skills',
    )
  })

  test('is not listed or found when its flag is off', async ({
    page,
    request,
  }) => {
    const dialog = await openSettings(page, request, false)

    await expect(dialog.category('Comfy', { exact: true })).toBeVisible()
    await expect(dialog.category(PAGE_NAME)).toHaveCount(0)

    await dialog.searchBox.fill('mcp')
    await expect(dialog.category(PAGE_NAME)).toHaveCount(0)
  })
})
