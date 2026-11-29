import { expect } from '@playwright/test'

import { customDeploymentTest as test } from '@e2e/fixtures/customDeploymentFixture'
import {
  NEW_DEPLOYMENT,
  NO_DEPLOYMENTS,
  PLAIN_DEPLOYMENT,
  QA_DEPLOYMENT,
  listingOf
} from '@e2e/fixtures/data/deploymentListing'
import { MISSING_PACK_NODE_TYPES } from '@e2e/fixtures/data/missingPackNodes'
import {
  NEW_BUILD,
  buildFailed,
  buildProgress,
  deploySent,
  deploymentReady
} from '@e2e/fixtures/data/platformFrameMessages'

test.describe(
  'Flow 1: make a Custom Build from a missing node',
  { tag: '@cloud' },
  () => {
    test.use({ listing: listingOf([PLAIN_DEPLOYMENT]) })

    test(
      'opens the Custom Build steps with the workflow when a workflow needs a missing node pack',
      { tag: '@smoke' },
      async ({ editor, platform, deployments }) => {
        await editor.openWorkflowMissingAPack()

        await expect(editor.card).toBeVisible()
        await expect(editor.card).toContainText(
          'Create a Custom Build to run this workflow'
        )
        await expect(editor.cardMissingItems).toContainText(
          '1 missing node pack'
        )
        await expect(editor.cardMissingItems).toContainText(
          'test-missing-node-pack'
        )
        await expect
          .poll(() => deployments.compatibilityChecks.at(-1)?.node_types)
          .toEqual(MISSING_PACK_NODE_TYPES)

        await test.step('the issues toast offers it again after the dialog is closed', async () => {
          await editor.closeCard()
          await expect(editor.issuesToastOffer).toHaveText(
            'Create Custom Build'
          )

          await editor.issuesToastOffer.click()
          await expect(editor.card).toBeVisible()
        })

        await editor.cardPlatformButton.click()

        await expect(platform.dialog).toBeVisible()
        await expect(platform.frame).toHaveAttribute('title', 'Custom Build')
        await expect(editor.card).toHaveCount(0)
        await platform.expectOpenedAt({ step: 'new' })
        await platform.expectWorkflowHandedOver(
          'missing_nodes_same_pack.json',
          MISSING_PACK_NODE_TYPES
        )
      }
    )

    test(
      'keeps building with the dialog closed and offers Switch when the deployment is ready',
      { tag: '@smoke' },
      async ({ editor, platform, runOn, deployments, toast }) => {
        await editor.openWorkflowMissingAPack()
        await editor.cardPlatformButton.click()
        await expect(platform.dialog).toBeVisible()

        await test.step('Platform reports the build started', async () => {
          await platform.post(NEW_BUILD)

          await expect(platform.dialog).toBeHidden()
          await expect(platform.frame).toHaveCount(1)
          const building = toast.withText('Building qa-new-deployment')
          await expect(building).toBeVisible()
          await expect(building).toContainText(
            'This takes a few minutes. You can keep working.'
          )
          await expect(runOn.building).toBeVisible()
          await toast.dismiss(building)
        })

        await test.step('Run on lists the build, and showing and closing the dialog again does not stop it', async () => {
          await runOn.open()
          await expect(runOn.row(NEW_BUILD.buildId)).toContainText(
            'qa-new-deployment'
          )
          await expect(runOn.row(NEW_BUILD.buildId)).toContainText('Building')

          await runOn.create.click()
          await expect(platform.dialog).toBeVisible()

          await platform.closeButton.click()
          await expect(platform.dialog).toBeHidden()
          await expect(platform.frame).toHaveCount(1)
          expect(platform.loads).toHaveLength(1)
        })

        await test.step('progress shows beside Run on', async () => {
          await platform.post(buildProgress(NEW_BUILD, 3, 'Assemble'))
          await runOn.trigger.hover()
          await expect(
            runOn.buildTooltip('Building qa-new-deployment')
          ).toHaveText('Building qa-new-deployment Step 3 of 7')

          await platform.post(
            deploySent(NEW_BUILD, NEW_DEPLOYMENT.deployment_id)
          )
          await expect(
            runOn.buildTooltip('Deploying qa-new-deployment')
          ).toBeVisible()
        })

        await test.step('the deployment becomes ready', async () => {
          deployments.serveListing(
            listingOf([NEW_DEPLOYMENT, PLAIN_DEPLOYMENT])
          )
          await platform.post(
            deploymentReady(NEW_BUILD, NEW_DEPLOYMENT.deployment_id)
          )

          const ready = toast.withText('qa-new-deployment is ready')
          await expect(ready).toBeVisible()
          await expect(ready).toContainText(
            'Switching reloads the editor. Your tabs stay open.'
          )
          await expect(editor.noticeAction(ready, 'Switch')).toBeVisible()
          await expect(runOn.building).toHaveCount(0)
          await expect(platform.frame).toHaveCount(0)
        })
      }
    )

    test.describe('when Switch is pressed on the ready notice', () => {
      test.use({ boots: 2 })

      test(
        'Switch on the ready notice reloads the editor onto the new deployment, and Run goes to it',
        { tag: '@slow' },
        async ({ editor, platform, runOn, deployments, toast }) => {
          await editor.openWorkflowMissingAPack()
          await editor.cardPlatformButton.click()
          await platform.post(NEW_BUILD)
          await platform.post(
            deploySent(NEW_BUILD, NEW_DEPLOYMENT.deployment_id)
          )
          deployments.serveListing(
            listingOf([NEW_DEPLOYMENT, PLAIN_DEPLOYMENT])
          )
          await platform.post(
            deploymentReady(NEW_BUILD, NEW_DEPLOYMENT.deployment_id)
          )
          const ready = toast.withText('qa-new-deployment is ready')
          await expect(ready).toBeVisible()

          await editor.noticeAction(ready, 'Switch').click()

          await expect
            .poll(() => deployments.picks)
            .toEqual([
              { method: 'PUT', deploymentId: NEW_DEPLOYMENT.deployment_id }
            ])
          await expect(
            toast.withText('Running on qa-new-build · qa-new-deployment')
          ).toBeVisible({ timeout: 45_000 })
          await expect(runOn.buildName).toHaveText('qa-new-build', {
            timeout: 45_000
          })
          await expect(
            editor.workflowTab('missing_nodes_same_pack')
          ).toHaveCount(1)

          await editor.runButton.click()

          await expect.poll(() => deployments.runs.length).toBe(1)
          expect(deployments.runs[0].headers()['comfy-loaded-release']).toBe(
            NEW_DEPLOYMENT.release_id
          )
        }
      )
    })
  }
)

test.describe(
  'Flow 2: make a Custom Build from Extensions',
  { tag: '@cloud' },
  () => {
    test.describe('in a workspace whose deployment runs the workflow', () => {
      test.use({ listing: listingOf([QA_DEPLOYMENT]) })

      test('Extensions opens the Custom Build steps at the custom nodes step with the open workflow', async ({
        editor,
        platform
      }) => {
        await editor.openWorkflowMissingAPack()
        await expect(editor.switchCard).toBeVisible()

        await editor.closeSwitchCard()
        await editor.extensionsButton.click()

        await expect(platform.dialog).toBeVisible()
        await platform.expectOpenedAt({ step: 'new', start: 'nodes' })
        await platform.expectWorkflowHandedOver(
          'missing_nodes_same_pack.json',
          MISSING_PACK_NODE_TYPES
        )
      })
    })

    test.describe('in a workspace with no deployment', () => {
      test.use({ listing: NO_DEPLOYMENTS })

      test('Extensions explains Custom Builds first, then opens the steps from Get started', async ({
        editor,
        platform
      }) => {
        await editor.extensionsButton.click()

        await expect(editor.card).toBeVisible()
        await expect(editor.card).toContainText(
          'Deploy Custom Nodes on Comfy Cloud'
        )
        await expect(editor.cardPlatformButton).toHaveText('Get started')

        await editor.cardPlatformButton.click()

        await expect(platform.dialog).toBeVisible()
        await expect(editor.card).toHaveCount(0)
        await platform.expectOpenedAt({ step: 'new', start: 'nodes' })
      })
    })
  }
)

test.describe(
  'Flow 3 support: a reload while a Custom Build is building',
  { tag: '@cloud' },
  () => {
    test.use({ listing: listingOf([QA_DEPLOYMENT]), boots: 2 })

    test(
      'keeps following a build after the editor tab is reloaded',
      { tag: '@slow' },
      async ({ editor, platform, runOn, deployments, toast, page }) => {
        await editor.extensionsButton.click()
        await platform.post(NEW_BUILD)
        await expect(toast.withText('Building qa-new-deployment')).toBeVisible()

        await page.reload()

        await expect(toast.withText('Building qa-new-deployment')).toBeVisible({
          timeout: 45_000
        })
        await expect(runOn.building).toBeVisible({ timeout: 45_000 })
        await expect(platform.dialog).toBeHidden()
        await expect(platform.frame).toHaveCount(1)
        await platform.expectOpenedAt({
          step: 'follow',
          release: NEW_BUILD.releaseId,
          version: '1'
        })

        deployments.serveListing(listingOf([NEW_DEPLOYMENT, QA_DEPLOYMENT]))
        await platform.post(deploySent(NEW_BUILD, NEW_DEPLOYMENT.deployment_id))
        await platform.post(
          deploymentReady(NEW_BUILD, NEW_DEPLOYMENT.deployment_id)
        )

        const ready = toast.withText('qa-new-deployment is ready')
        await expect(ready).toBeVisible()
        await expect(editor.noticeAction(ready, 'Switch')).toBeVisible()
        await expect(runOn.building).toHaveCount(0)
      }
    )
  }
)

test.describe('Flow 9: a build that fails', { tag: '@cloud' }, () => {
  test.use({ listing: listingOf([QA_DEPLOYMENT]) })

  test('says the build failed and leaves nothing building under Run on', async ({
    editor,
    platform,
    runOn,
    toast
  }) => {
    await editor.extensionsButton.click()
    await platform.post(NEW_BUILD)
    await expect(runOn.building).toBeVisible()

    await platform.post(
      buildFailed(
        NEW_BUILD,
        'freeze: pin node: git ls-remote: repository not found or not accessible'
      )
    )

    const failed = toast.toastErrors.filter({
      hasText: 'Build failed. qa-new-deployment was not deployed.'
    })
    await expect(failed).toBeVisible()
    await expect(editor.noticeAction(failed, 'View details')).toBeVisible()
    await expect(runOn.building).toHaveCount(0)

    const details = await platform.openedTab(() =>
      editor.noticeAction(failed, 'View details').click()
    )

    expect(details.pathname).toBe(
      `/profile/builds/${NEW_BUILD.buildId}/releases/${NEW_BUILD.releaseId}`
    )
    expect(details.searchParams.get('workspace')).toBe(platform.workspaceId)

    await runOn.open()

    await expect(runOn.row(NEW_BUILD.buildId)).toHaveCount(0)
    await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).toBeVisible()
    await expect(runOn.menu).not.toContainText('Building')
  })
})
