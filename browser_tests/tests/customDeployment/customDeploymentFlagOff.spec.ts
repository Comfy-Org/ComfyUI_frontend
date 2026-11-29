import { expect } from '@playwright/test'

import { HANDOFF_NONCE } from '@e2e/fixtures/components/PlatformFrameDialog'
import { customDeploymentTest as test } from '@e2e/fixtures/customDeploymentFixture'
import { NO_DEPLOYMENTS } from '@e2e/fixtures/data/deploymentListing'

test.describe(
  'Flow 10: without the build steps in the editor',
  { tag: '@cloud' },
  () => {
    test.use({ buildStepsInEditor: false, listing: NO_DEPLOYMENTS })

    test('Run on and Extensions point to Platform instead of opening the build steps', async ({
      editor,
      runOn,
      platform,
      deployments
    }) => {
      await runOn.open()
      await expect(runOn.cloudRow).toBeVisible()
      await expect(runOn.empty).toHaveText(
        'This workspace has no deployments yet.'
      )

      await runOn.create.click()

      await expect(editor.card).toBeVisible()
      await expect(editor.cardPlatformButton).toContainText(
        'Create on Platform'
      )
      await platform.expectLinksToBuilds(editor.cardPlatformButton)

      const fromRunOn = await platform.openedTab(() =>
        editor.cardPlatformButton.click()
      )

      expect(fromRunOn.pathname).toBe('/profile/builds')
      await expect(editor.card).toHaveCount(0)
      await expect(platform.dialog).toHaveCount(0)

      await editor.extensionsButton.click()

      await expect(editor.card).toContainText(
        'Deploy Custom Nodes on Comfy Cloud'
      )
      await expect(editor.cardPlatformButton).toContainText(
        'Deploy on Platform'
      )
      await platform.expectLinksToBuilds(editor.cardPlatformButton)

      const fromExtensions = await platform.openedTab(() =>
        editor.cardPlatformButton.click()
      )

      expect(fromExtensions.pathname).toBe('/profile/builds')
      await expect(editor.card).toHaveCount(0)
      await expect(platform.dialog).toHaveCount(0)
      expect(platform.loads).toHaveLength(0)

      await test.step('Run sends the job to Comfy Cloud', async () => {
        await editor.runButton.click()

        await expect.poll(() => deployments.runs.length).toBe(1)
        expect(
          deployments.runs[0].headers()['comfy-loaded-release']
        ).toBeUndefined()
        await expect(editor.queueBanner).toHaveText('Job queued')
        expect(deployments.runs).toHaveLength(1)
      })
    })

    test('a workflow that needs a missing node pack opens Platform in a new tab, not build steps in the editor', async ({
      editor,
      platform
    }) => {
      await editor.openWorkflowMissingAPack()
      await expect(editor.card).toBeVisible()

      await test.step('the issues toast opens the same dialog', async () => {
        await editor.closeCard()
        await editor.issuesToastOffer.click()

        await expect(editor.card).toBeVisible()
      })

      const wizard = await platform.openedTab(() =>
        editor.cardPlatformButton.click()
      )

      expect(wizard.pathname).toBe('/profile/builds/new')
      expect(wizard.searchParams.get('step')).toBe('import')
      expect(wizard.searchParams.get('handoff')).toMatch(HANDOFF_NONCE)
      await expect(platform.dialog).toHaveCount(0)
      expect(platform.loads).toHaveLength(0)
    })
  }
)
