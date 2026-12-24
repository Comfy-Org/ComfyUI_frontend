import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { z } from 'zod'

import type { zSharedWorkflowResponse } from '@/platform/workflow/sharing/schemas/shareSchemas'

type SharedWorkflowResponse = z.input<typeof zSharedWorkflowResponse>

const shareId = 'fe828-long-name'

// Unbroken, space-free name (mimics a content-hash workflow name) that cannot
// wrap at whitespace and previously forced the dialog to scroll horizontally.
const longWorkflowName =
  'c23df0133afe9cf61a9c0e3b1f5d8a7e6429bd14f0a3c8e2d9b7165430fedcba99887766554433221100ffeeddccbbaa'

const longNameWorkflowResponse: SharedWorkflowResponse = {
  share_id: shareId,
  workflow_id: 'fe828-long-name-workflow',
  name: longWorkflowName,
  listed: true,
  publish_time: '2026-05-01T00:00:00Z',
  workflow_json: {
    version: 0.4,
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
  },
  assets: [],
}

async function mockLongNameSharedWorkflow(page: Page): Promise<void> {
  await page.route(`**/workflows/published/${shareId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(longNameWorkflowResponse),
    })
  })
}

const test = comfyPageFixture

test.describe('Open shared workflow dialog', { tag: '@ui' }, () => {
  test.use({ initialUrl: `/?share=${shareId}` })

  test.beforeEach(async ({ page }) => {
    await mockLongNameSharedWorkflow(page)
  })

  test('wraps a long workflow name instead of scrolling horizontally', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage

    const dialog = page.getByTestId(TestIds.dialogs.openSharedWorkflow)
    await expect(
      dialog.getByTestId(TestIds.dialogs.openSharedWorkflowTitle),
    ).toBeVisible()

    const heading = dialog.locator('main h2')
    await expect(heading).toHaveText(longWorkflowName)

    const { scrollWidth, clientWidth } = await dialog.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1)
  })
})

const assetsShareId = 'front5237-assets'

const assetsWorkflowResponse: SharedWorkflowResponse = {
  share_id: assetsShareId,
  workflow_id: 'front5237-assets-workflow',
  name: 'Seedance2.5_3DBlockout_Character_Turnaround',
  listed: true,
  publish_time: '2026-12-01T00:00:00Z',
  workflow_json: {
    version: 0.4,
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
  },
  assets: ['2.png', 'hero.png', 'ball.png'].map((name) => ({
    id: `front5237-${name}`,
    name,
    in_library: false,
    model: false,
    public: false,
    preview_url: '',
    storage_url: '',
  })),
}

const viewports = {
  mobile: { width: 393, height: 851 },
  'short mobile': { width: 375, height: 667 },
  desktop: { width: 1280, height: 800 },
} as const

for (const [label, viewport] of Object.entries(viewports)) {
  test.describe(
    `Open shared workflow dialog with non-owned assets (${label})`,
    { tag: '@ui' },
    () => {
      test.use({ initialUrl: `/?share=${assetsShareId}`, viewport })

      test.beforeEach(async ({ page }) => {
        await page.route(
          `**/workflows/published/${assetsShareId}`,
          async (route) => {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(assetsWorkflowResponse),
            })
          },
        )
      })

      test('keeps the workflow name readable and the asset panel inside the dialog', async ({
        comfyPage,
      }) => {
        const { page } = comfyPage

        const dialog = page.getByTestId(TestIds.dialogs.openSharedWorkflow)
        const heading = dialog.locator('main h2')
        const assets = dialog.getByTestId(
          TestIds.dialogs.openSharedWorkflowAssets,
        )
        await expect(heading).toHaveText(assetsWorkflowResponse.name)
        await expect(assets).toBeVisible()

        await expect(async () => {
          const dialogBox = await dialog.boundingBox()
          const headingBox = await heading.boundingBox()
          const assetsBox = await assets.boundingBox()
          if (!dialogBox || !headingBox || !assetsBox)
            throw new Error(
              'Expected dialog, heading and assets to be laid out',
            )

          expect(
            headingBox.width,
            'workflow name column width',
          ).toBeGreaterThan(200)
          expect(
            assetsBox.x + assetsBox.width,
            'asset panel right edge',
          ).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 1)

          if (label !== 'desktop') {
            expect(
              assetsBox.y,
              'asset panel below the name',
            ).toBeGreaterThanOrEqual(headingBox.y + headingBox.height)
          } else {
            expect(
              assetsBox.x,
              'asset panel beside the name',
            ).toBeGreaterThanOrEqual(headingBox.x + headingBox.width)
          }

          const { scrollWidth, clientWidth } = await dialog.evaluate((el) => ({
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
          }))
          expect(scrollWidth, 'dialog horizontal overflow').toBeLessThanOrEqual(
            clientWidth + 1,
          )

          for (const testId of [
            TestIds.dialogs.openSharedWorkflowCancel,
            TestIds.dialogs.openSharedWorkflowOpenWithoutImporting,
            TestIds.dialogs.openSharedWorkflowConfirm,
          ]) {
            const buttonBox = await dialog.getByTestId(testId).boundingBox()
            if (!buttonBox) throw new Error(`Expected ${testId} to be laid out`)
            expect(buttonBox.x, `${testId} left edge`).toBeGreaterThanOrEqual(
              dialogBox.x - 1,
            )
            expect(
              buttonBox.x + buttonBox.width,
              `${testId} right edge`,
            ).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 1)
            expect(
              buttonBox.y + buttonBox.height,
              `${testId} bottom edge`,
            ).toBeLessThanOrEqual(dialogBox.y + dialogBox.height + 1)
          }
        }).toPass({ timeout: 5000 })
      })
    },
  )
}
