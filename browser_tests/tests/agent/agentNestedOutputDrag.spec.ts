import { expect } from '@playwright/test'

import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { AssetsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import {
  MULTI_OUTPUT_FIRST,
  MULTI_OUTPUT_JOB_ID,
  MULTI_OUTPUT_SECOND,
} from '@e2e/fixtures/data/assetFixtures'
import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'

test.describe(
  'Nested job output dragged to the composer',
  { tag: '@cloud' },
  () => {
    test.beforeEach(async ({ page, agentFlagEnabled }) => {
      await test.step('serve an empty job-asset list so stacked outputs render unenriched', () =>
        page.route(
          new RegExp(`/api/jobs/${MULTI_OUTPUT_JOB_ID}/assets(\\?.*)?$`),
          async (route) =>
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ assets: [], total: 0, has_more: false }),
            }),
        ))

      await bootAgentApp(page, agentFlagEnabled, {
        assets: {
          assets: [MULTI_OUTPUT_FIRST, MULTI_OUTPUT_SECOND],
          total: 2,
          has_more: false,
        },
      })
    })

    test('attaches the nested output that was dragged, not the card representative', async ({
      page,
    }) => {
      const agentPanel = new AgentPanel(page)
      await agentPanel.open()

      const assets = new AssetsSidebarTab(page)
      await assets.open()
      await assets.openSettingsMenu()
      await assets.listViewOption.click()
      await assets.closeSettingsMenu()

      await expect(
        assets.listRowByName(MULTI_OUTPUT_SECOND.name),
        "collapsed, the job is one row showing its last previewable output as the card's representative",
      ).toBeVisible()
      await expect(assets.listRowByName(MULTI_OUTPUT_FIRST.name)).toHaveCount(0)

      await assets.expandOutputStack()

      const nestedRow = assets.listRowByName(MULTI_OUTPUT_FIRST.name)
      await expect(nestedRow).toBeVisible()

      await nestedRow.dragTo(agentPanel.root)

      await expect(
        agentPanel.attachmentChip(MULTI_OUTPUT_FIRST.name),
      ).toBeVisible()
      await expect(
        agentPanel.attachmentChip(MULTI_OUTPUT_SECOND.name),
        'attaching the representative instead of the dragged row is the reported failure, which a bare count would miss',
      ).toHaveCount(0)
      await expect(agentPanel.attachmentChips).toHaveCount(1)
    })
  },
)
