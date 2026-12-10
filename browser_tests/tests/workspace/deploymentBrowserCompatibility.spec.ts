import { expect } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import {
  DEPLOYMENT_LISTING,
  JUST_READY_DEPLOYMENT_ID,
  STOPPED_BUILD_DEPLOYMENT_ID,
  STOPPED_BUILD_LISTING,
  STOPPED_BUILD_RUNS_THE_PACK
} from '@e2e/fixtures/data/deploymentListing'
import {
  deploymentCompatibilityTest as test,
  deploymentRecheckTest
} from '@e2e/fixtures/deploymentCompatibilityFixture'
import {
  MISSING_PACK_WORKFLOW,
  bootCloudWithBuilds
} from '@e2e/fixtures/utils/customBuildOfferCloud'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

comfyPageFixture(
  'offers Workspace Home after opening a deployment deep link',
  { tag: '@cloud' },
  async ({ page }) => {
    comfyPageFixture.slow()
    const deploymentId = 'dep-legacy-browser'
    await bootCloudWithBuilds(
      page,
      {
        builds_visible: true,
        pick_source: 'browser',
        items: DEPLOYMENT_LISTING.items
      },
      { cloud: { missing_node_types: [] }, deployments: [] }
    )
    await page.route(
      '**/api/workspaces/ws-personal/deployment',
      async (route) => {
        await page.route(
          '**/api/workspaces/ws-personal/deployments',
          (listing) => listing.fulfill(jsonRoute(DEPLOYMENT_LISTING))
        )
        await route.fulfill({ status: 204 })
      }
    )

    const url = new URL(page.url())
    url.searchParams.set('workspace', 'ws-personal')
    url.searchParams.set('deployment', deploymentId)
    const pickRequest = page.waitForRequest(
      (request) =>
        request.method() === 'PUT' &&
        new URL(request.url()).pathname ===
          '/api/workspaces/ws-personal/deployment'
    )
    await page.goto(url.href)

    expect((await pickRequest).postDataJSON()).toEqual({
      deployment_id: deploymentId
    })
    await expect(page.getByTestId('deployment-switcher-trigger')).toContainText(
      'Legacy Browser Studio',
      { timeout: 45_000 }
    )
    await expect(
      page.getByRole('link', { name: 'Workspace Home' })
    ).toBeVisible()
  }
)

test.describe(
  'Deployment browser compatibility',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      initialLocalStorage: {
        'Comfy.Workspace.LastWorkspaceId': 'ws-team'
      }
    })

    test('shows deployment choices without AbortSignal.timeout', async ({
      comfyPage
    }) => {
      const page = comfyPage.page
      const trigger = page.getByTestId('deployment-switcher-trigger')
      await expect(trigger).toBeVisible()

      await trigger.click()

      await expect(
        page.getByTestId('deployment-row-dep-legacy-browser')
      ).toContainText('Legacy Browser Studio')
    })
  }
)

deploymentRecheckTest.describe(
  'Deployment compatibility recheck',
  { tag: ['@cloud', '@ui'] },
  () => {
    deploymentRecheckTest.use({
      initialLocalStorage: {
        'Comfy.Workspace.LastWorkspaceId': 'ws-team'
      }
    })

    deploymentRecheckTest(
      'Run on lists a just-ready deployment as compatible once the recheck answers',
      async ({ comfyPage }) => {
        const page = comfyPage.page
        const trigger = page.getByTestId('deployment-switcher-trigger')
        const compatible = page.getByRole('group', {
          name: 'Compatible builds'
        })
        const incompatible = page.getByRole('group', {
          name: 'Incompatible builds'
        })
        const rowTestId = `deployment-row-${JUST_READY_DEPLOYMENT_ID}`

        await deploymentRecheckTest.step('Open Run on', async () => {
          await trigger.click()
        })

        await deploymentRecheckTest.step(
          'The deployment moves to the compatible list',
          async () => {
            await expect(compatible.getByTestId(rowTestId)).toBeVisible({
              timeout: 15_000
            })
          }
        )

        await deploymentRecheckTest.step(
          'The deployment is not under Incompatible builds',
          async () => {
            await expect(incompatible.getByTestId(rowTestId)).toHaveCount(0)
          }
        )

        await deploymentRecheckTest.step(
          'The deployment does not say it could not be checked',
          async () => {
            await expect(page.getByTestId(rowTestId)).not.toContainText(
              'Could not check'
            )
          }
        )
      }
    )
  }
)

comfyPageFixture.describe(
  'Switch to a stopped Custom Build',
  { tag: ['@cloud', '@ui'] },
  () => {
    comfyPageFixture(
      'offers Switch to the only build that runs the workflow while it is stopped, and picks it',
      async ({ page }) => {
        comfyPageFixture.slow()
        await bootCloudWithBuilds(
          page,
          STOPPED_BUILD_LISTING,
          STOPPED_BUILD_RUNS_THE_PACK
        )
        await page.route('**/api/workspaces/*/deployment', (route) =>
          route.fulfill({ status: 204 })
        )

        const dialog = page.getByTestId('switch-deployment-card')
        const runOn = dialog.getByRole('combobox', { name: 'Run on' })
        const stoppedOption = page.getByRole('option', {
          name: /Stopped Pack Studio/
        })

        await comfyPageFixture.step('Load the workflow', async () => {
          await page
            .locator('#comfy-file-input')
            .setInputFiles(MISSING_PACK_WORKFLOW)
          await expect(dialog).toBeVisible({ timeout: 15_000 })
        })

        await comfyPageFixture.step(
          'Switch names the stopped build, and its option is not disabled',
          async () => {
            await expect(
              dialog.getByRole('button', { name: 'Switch' })
            ).toBeVisible()
            await expect(runOn).toContainText('Stopped Pack Studio')
            await runOn.click()
            await expect(stoppedOption).toBeVisible()
            await expect(stoppedOption).not.toHaveAttribute(
              'aria-disabled',
              'true'
            )
            await stoppedOption.click()
            await expect(stoppedOption).toBeHidden()
          }
        )

        await comfyPageFixture.step(
          'Switch picks the stopped build',
          async () => {
            const pickRequest = page.waitForRequest(
              (request) =>
                request.method() === 'PUT' &&
                new URL(request.url()).pathname.endsWith(
                  '/workspaces/ws-personal/deployment'
                )
            )
            await dialog.getByRole('button', { name: 'Switch' }).click()
            expect((await pickRequest).postDataJSON()).toEqual({
              deployment_id: STOPPED_BUILD_DEPLOYMENT_ID
            })
          }
        )
      }
    )
  }
)
