import { assetLineageFixture as test } from '@e2e/fixtures/assetLineageFixture'
import {
  EXPORT_FILE_NAME,
  GENERATED_FILE,
  OTHER_RUN_FILE,
  SECOND_OUTPUT,
  SOURCE_FILE,
} from '@e2e/fixtures/data/assetLineage'
import { expect } from '@playwright/test'

test.describe('Asset history', { tag: ['@cloud', '@ui'] }, () => {
  test('stays out of the asset details while the lineage flag is off', async ({
    assetDetails,
    lineage,
  }) => {
    await lineage.boot({ lineagePanelEnabled: false })
    await lineage.enableAssetManagement()

    await lineage.openGeneratedFile()

    await expect(assetDetails.fileTitle(GENERATED_FILE.name)).toBeVisible()
    await expect(
      assetDetails.root.getByTestId('asset-details-open-workflow'),
    ).toBeVisible()
    await expect(assetDetails.generationDetails).toBeHidden()
    await expect(assetDetails.sources).toBeHidden()
    await expect(assetDetails.exportHistoryButton).toBeHidden()
    expect(lineage.lineageRequests).toEqual([])
  })

  test('stays out of the selection bar while the lineage flag is off', async ({
    lineage,
  }) => {
    await lineage.boot({ lineagePanelEnabled: false })

    const assetsTab = await lineage.selectGeneratedFile()

    await expect(assetsTab.downloadSelectedButton).toBeVisible()
    await expect(assetsTab.selectionMenuButton).toBeHidden()
    expect(lineage.lineageRequests).toEqual([])
  })

  test.describe('with the lineage flag on', () => {
    test.beforeEach(async ({ lineage }) => {
      await lineage.boot({ lineagePanelEnabled: true })
    })

    test('follows a generated file to its source and back', async ({
      assetDetails,
      lineage,
    }) => {
      await lineage.openGeneratedFile()

      await expect(assetDetails.fileTitle(GENERATED_FILE.name)).toBeVisible()
      await expect(assetDetails.generationDetails).toContainText(
        'Harbor at dusk',
      )
      await expect(
        assetDetails.generationDetails.getByText('v3', { exact: true }),
      ).toBeVisible()

      await assetDetails.sourceFile(SOURCE_FILE.name).click()

      await expect(assetDetails.fileTitle(SOURCE_FILE.name)).toBeVisible()
      await expect(assetDetails.generationDetails).not.toContainText(
        'Harbor at dusk',
      )

      await assetDetails.backButton.click()

      await expect(assetDetails.fileTitle(GENERATED_FILE.name)).toBeVisible()
      await expect(assetDetails.generationDetails).toContainText(
        'Harbor at dusk',
      )
      await expect(assetDetails.openedFiles).toBeHidden()
    })

    test('opens how a completed run made its file from Job History', async ({
      assetDetails,
      lineage,
    }) => {
      await lineage.openGeneratedFileFromJobHistory()

      await expect(assetDetails.fileTitle(GENERATED_FILE.name)).toBeVisible()
      await expect(assetDetails.generationDetails).toContainText(
        'Harbor at dusk',
      )
      await expect(assetDetails.sourceFile(SOURCE_FILE.name)).toBeVisible()
    })

    test('loads the history on Try again after a failed request', async ({
      assetDetails,
      lineage,
    }) => {
      await lineage.failHistoryOnce()

      await lineage.openGeneratedFile()

      await expect(assetDetails.generationDetails).toContainText(
        "History can't load right now",
      )
      await expect(assetDetails.sources).toBeHidden()

      await assetDetails.tryAgainButton.click()

      await expect(assetDetails.generationDetails).toContainText(
        'Harbor at dusk',
      )
      await expect(assetDetails.sourceFile(SOURCE_FILE.name)).toBeVisible()
    })

    test('exports the history as a ZIP once the server has built it', async ({
      assetDetails,
      lineage,
      page,
      toast,
    }) => {
      await lineage.mockExport()
      await lineage.openGeneratedFile()

      await assetDetails.exportHistoryButton.click()
      await expect(assetDetails.exportDialog).toBeVisible()
      const downloading = page.waitForEvent('download')
      await assetDetails.confirmExportButton.click()

      const download = await downloading
      expect(download.suggestedFilename()).toBe(EXPORT_FILE_NAME)
      expect(lineage.exportRequests).toEqual([
        { asset_ids: [GENERATED_FILE.id] },
      ])
      expect(lineage.taskPolls).toEqual(['running', 'completed'])
      await expect(assetDetails.exportDialog).toBeHidden()
      await expect(toast.toastSuccesses).toContainText('History downloaded')
    })

    test('says when to come back once the hourly export limit is reached', async ({
      assetDetails,
      lineage,
      toast,
    }) => {
      await lineage.refuseExportFor(30 * 60)
      await lineage.openGeneratedFile()

      await assetDetails.exportHistoryButton.click()
      await assetDetails.confirmExportButton.click()

      await expect(toast.toastErrors).toContainText(
        "You've reached the hourly export limit. Try again in 30 minutes.",
      )
      await expect(assetDetails.confirmExportButton).toBeEnabled()
    })

    test('exports every file behind the selected cards and keeps the selection', async ({
      assetDetails,
      lineage,
      page,
      toast,
    }) => {
      await lineage.addSecondOutput()
      await lineage.mockExport()
      const assetsTab = await lineage.selectGeneratedFile()
      await expect(assetsTab.selectionCountButton).toHaveText('2 selected')

      await assetsTab.exportSelectedHistory()
      await expect(assetDetails.exportDialog).toContainText(
        'Download the history of these 2 files as one ZIP to keep or share.',
      )
      const downloading = page.waitForEvent('download')
      await assetDetails.confirmExportButton.click()

      await expect(assetDetails.exportDialog).toBeHidden()
      await expect(assetsTab.exportHistoryPanel).toContainText(
        'History of 2 files',
      )
      expect((await downloading).suggestedFilename()).toBe(EXPORT_FILE_NAME)
      expect(
        lineage.exportRequests.map(({ asset_ids }) => [...asset_ids].sort()),
      ).toEqual([[GENERATED_FILE.id, SECOND_OUTPUT.id]])
      await expect(toast.toastSuccesses).toContainText('History downloaded')
      await expect(assetsTab.exportHistoryPanel).toBeHidden()
      await expect(assetsTab.selectionCountButton).toHaveText('2 selected')
    })

    test('blocks the export above the limit until enough files are unselected', async ({
      assetDetails,
      lineage,
      page,
    }) => {
      await lineage.addFullExportAndOtherRun()
      const assetsTab = await lineage.selectGeneratedFile()
      await expect(assetsTab.selectionCountButton).toHaveText('50 selected')
      await expect(assetsTab.exportLimitBanner).toBeHidden()

      const otherCard = assetsTab.getAssetCardByName('harbor-night')
      await otherCard.click({ modifiers: ['ControlOrMeta'] })
      const limit =
        'You can export the history of up to 50 files at a time. Unselect 1 file to continue.'
      await expect(assetsTab.exportLimitBanner).toHaveText(limit)

      await assetsTab.selectionMenuButton.press('Enter')
      await expect(assetsTab.exportHistoryItem).toBeFocused()
      await expect(assetsTab.exportHistoryItem).toBeDisabled()
      await expect(assetsTab.exportHistoryItem).toHaveAccessibleDescription(
        limit,
      )
      await page.keyboard.press('Enter')
      await expect(assetDetails.exportDialog).toBeHidden()
      await page.keyboard.press('Escape')
      await expect(assetsTab.selectionMenuButton).toBeFocused()

      await otherCard.click({ modifiers: ['ControlOrMeta'] })
      await expect(assetsTab.exportLimitBanner).toBeHidden()
      await assetsTab.exportSelectedHistory()
      await expect(assetDetails.exportDialog).toContainText('these 50 files')

      await page.keyboard.press('Escape')
      await expect(assetDetails.exportDialog).toBeHidden()
      await expect(assetsTab.selectionMenuButton).toBeFocused()
    })

    test('starts another export while one is still running', async ({
      assetDetails,
      lineage,
    }) => {
      await lineage.addOtherRun()
      await lineage.keepExportsRunning()
      const assetsTab = await lineage.selectGeneratedFile()
      await assetsTab.exportSelectedHistory()
      await assetDetails.confirmExportButton.click()
      await expect(assetsTab.exportHistoryPanel).toContainText(
        'Preparing the ZIP for 1 file…',
      )

      await assetsTab.getAssetCardByName('harbor-night').click()
      await assetsTab.exportSelectedHistory()
      await assetDetails.confirmExportButton.click()

      await expect(assetsTab.exportHistoryPanel).toContainText(
        'Preparing 2 ZIPs…',
      )
      expect(lineage.exportRequests).toEqual([
        { asset_ids: [GENERATED_FILE.id] },
        { asset_ids: [OTHER_RUN_FILE.id] },
      ])
    })

    test('keeps Cancel export out of keyboard reach while the panel is folded', async ({
      assetDetails,
      lineage,
      page,
    }) => {
      await lineage.keepExportsRunning()
      const assetsTab = await lineage.selectGeneratedFile()
      await assetsTab.exportSelectedHistory()
      await assetDetails.confirmExportButton.click()
      const panel = assetsTab.exportHistoryPanel
      const cancel = panel.getByRole('button', { name: 'Cancel export' })
      const fold = panel.getByRole('button', { name: 'Collapse' })
      const unfold = panel.getByRole('button', { name: 'Expand' })

      await fold.press('Enter')
      await expect(unfold).toBeFocused()
      await expect(
        page.getByRole('status').filter({ hasText: 'Preparing the ZIP' }),
      ).toHaveText('Preparing the ZIP for 1 file…')
      await page.keyboard.press('Shift+Tab')
      await expect(unfold).not.toBeFocused()
      await expect(cancel).not.toBeFocused()

      await unfold.press('Enter')
      await expect(fold).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(cancel).toBeFocused()
    })
  })
})
