import { assetLineageFixture as test } from '@e2e/fixtures/assetLineageFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { GENERATED_FILE, WORKFLOW_NOTE } from '@e2e/fixtures/data/assetLineage'
import { APP_URL } from '@e2e/fixtures/utils/cloudAppSetup'
import { expect } from '@playwright/test'

test.describe('Asset workflow deep link', { tag: '@cloud' }, () => {
  test('opens the workflow that made the file when only the selected workspace has the flag', async ({
    lineage,
    page,
  }) => {
    await lineage.boot({ lineagePanelEnabled: false })
    await lineage.enableForSelectedWorkspaceOnly()
    const releaseWorkflow = await lineage.holdWorkflow()

    const started = lineage.waitForStartup()
    await page.goto(`${APP_URL}/?asset=${GENERATED_FILE.id}`)
    await expect(page).not.toHaveURL(/[?&]asset=/, { timeout: 45_000 })
    releaseWorkflow()
    await started

    await expect(new Topbar(page).getActiveTab()).toContainText('harbor-final')
    await expect(page.locator('textarea')).toHaveValue(WORKFLOW_NOTE)
  })

  test('leaves the link alone while the flag is off', async ({
    lineage,
    page,
  }) => {
    await lineage.boot({ lineagePanelEnabled: false })

    const started = lineage.waitForStartup()
    await page.goto(`${APP_URL}/?asset=${GENERATED_FILE.id}`)
    await started

    await expect(page).toHaveURL(new RegExp(`[?&]asset=${GENERATED_FILE.id}`))
    await expect(new Topbar(page).tabs).toHaveCount(1)
    await expect(new Topbar(page).getActiveTab()).not.toContainText(
      'harbor-final',
    )
  })
})
