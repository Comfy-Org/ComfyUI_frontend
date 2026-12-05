import { expect } from '@playwright/test'

import { customDeploymentTest as test } from '@e2e/fixtures/customDeploymentFixture'
import {
  QA_DEPLOYMENT,
  QA_DEPLOYMENT_STOPPED,
  QA_RELEASE_V1,
  listingOf
} from '@e2e/fixtures/data/deploymentListing'
import { MISSING_PACK_NODE_TYPES } from '@e2e/fixtures/data/missingPackNodes'

test.describe(
  'Flow 4: switch between Comfy Cloud and a deployment',
  { tag: '@cloud' },
  () => {
    test.use({ listing: listingOf([QA_DEPLOYMENT]), boots: 3 })

    test(
      'keeps the tabs across each switch, and back on Comfy Cloud offers the deployment that runs the open workflow',
      { tag: '@slow' },
      async ({ editor, runOn, deployments, toast }) => {
        const openTabs =
          await test.step('open the workflow on Comfy Cloud', async () => {
            await editor.openWorkflowMissingAPack()
            await expect(editor.switchCard).toBeVisible()

            await editor.closeSwitchCard()
            return editor.workflowTabNames()
          })

        await test.step('Run on, pick the deployment', async () => {
          await runOn.open()
          await expect(runOn.menu).toContainText(
            'Switching reloads the editor. Your tabs stay open.'
          )
          await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).toContainText(
            'qa-rgthree-test'
          )
          await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).toContainText(
            'qa-extensions-test'
          )
          await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).toContainText(
            'v1'
          )

          await runOn.row(QA_DEPLOYMENT.deployment_id).click()

          await expect
            .poll(() => deployments.picks)
            .toEqual([
              { method: 'PUT', deploymentId: QA_DEPLOYMENT.deployment_id }
            ])
          await expect(
            toast.withText('Running on qa-rgthree-test · qa-extensions-test')
          ).toBeVisible({ timeout: 45_000 })
          await expect(runOn.buildName).toHaveText('qa-rgthree-test', {
            timeout: 45_000
          })
          await expect(
            editor.workflowTab('missing_nodes_same_pack')
          ).toHaveCount(1)
          await expect.poll(() => editor.workflowTabNames()).toEqual(openTabs)
        })

        await test.step('Run on, pick Comfy Cloud again', async () => {
          await runOn.open()
          await runOn.cloudRow.click()

          await expect
            .poll(() => deployments.picks)
            .toEqual([
              { method: 'PUT', deploymentId: QA_DEPLOYMENT.deployment_id },
              { method: 'DELETE', deploymentId: null }
            ])
          await expect(toast.withText('Running on Comfy Cloud')).toBeVisible({
            timeout: 45_000
          })
          await expect(runOn.trigger).toBeVisible({ timeout: 45_000 })
          await expect(runOn.buildName).toHaveCount(0)
          await expect(
            editor.workflowTab('missing_nodes_same_pack')
          ).toHaveCount(1)
          await expect.poll(() => editor.workflowTabNames()).toEqual(openTabs)
        })

        await test.step('the dialog opens by itself for the restored workflow', async () => {
          await expect(editor.switchCard).toBeVisible()
          await expect(editor.switchCard).toContainText(
            'Run this workflow on a Custom Build'
          )
          await expect(editor.switchCard).toContainText('qa-rgthree-test')
          await expect(editor.switchCard).toContainText('Runs this workflow')
          await expect
            .poll(
              () =>
                deployments.compatibilityChecksSincePick().at(-1)?.node_types
            )
            .toEqual(MISSING_PACK_NODE_TYPES)
        })

        await editor.switchButton.click()

        await expect
          .poll(() => deployments.picks)
          .toEqual([
            { method: 'PUT', deploymentId: QA_DEPLOYMENT.deployment_id },
            { method: 'DELETE', deploymentId: null },
            { method: 'PUT', deploymentId: QA_DEPLOYMENT.deployment_id }
          ])
      }
    )
  }
)

test.describe('Flow 7: stop and start a deployment', { tag: '@cloud' }, () => {
  test.describe('with the editor open on a running deployment', () => {
    test.use({
      listing: listingOf([QA_DEPLOYMENT], QA_DEPLOYMENT.deployment_id)
    })

    test('shows Start in place of the version and holds Run once the deployment is stopped', async ({
      editor,
      runOn,
      platform,
      deployments
    }) => {
      await test.step('Run on while it runs', async () => {
        await runOn.open()

        await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).toContainText('v1')
        await expect(runOn.builds).toContainText('Manage builds')
        await platform.expectLinksToBuilds(runOn.builds)
      })

      await test.step('the deployment is stopped on Platform', async () => {
        deployments.serveListing(
          listingOf([QA_DEPLOYMENT_STOPPED], QA_DEPLOYMENT.deployment_id)
        )
        await runOn.close()
        await runOn.open()

        await expect(runOn.notice).toHaveText(
          "qa-rgthree-test · qa-extensions-test is stopped, so jobs won't run. Start it, or pick a ready deployment."
        )
        await expect(
          runOn.row(QA_DEPLOYMENT.deployment_id)
        ).toHaveAccessibleName('Start qa-rgthree-test · qa-extensions-test')
        await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).toContainText(
          'Start'
        )
        await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).not.toContainText(
          'v1'
        )
      })

      await test.step('Run is held', async () => {
        await runOn.close()
        await editor.runButton.hover()

        await expect(
          editor.runTooltip('This deployment is stopped. Click to switch.')
        ).toBeVisible()
      })

      await editor.runButton.click()

      await expect(runOn.notice).toBeVisible()
      expect(deployments.runs).toHaveLength(0)
    })
  })

  test.describe('with the editor on a stopped deployment', () => {
    test.use({
      listing: listingOf([QA_DEPLOYMENT_STOPPED], QA_DEPLOYMENT.deployment_id)
    })

    test('starts a stopped deployment from its row and runs on it once it is ready', async ({
      editor,
      runOn,
      deployments,
      page
    }) => {
      await runOn.open()
      await page.clock.install()
      await runOn.row(QA_DEPLOYMENT.deployment_id).click()

      await expect
        .poll(() => deployments.starts)
        .toEqual([QA_DEPLOYMENT.deployment_id])
      await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).toContainText(
        'Starting'
      )
      await expect(runOn.create).toBeVisible()
      await expect
        .poll(() =>
          deployments.listingReads
            .at(-1)
            ?.searchParams.get('started_deployment_id')
        )
        .toBe(QA_DEPLOYMENT.deployment_id)

      deployments.serveListing(
        listingOf([QA_DEPLOYMENT], QA_DEPLOYMENT.deployment_id)
      )
      await page.clock.fastForward(5_000)

      await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).toContainText('v1')
      await expect(runOn.row(QA_DEPLOYMENT.deployment_id)).not.toContainText(
        'Starting'
      )

      await runOn.close()
      await editor.runButton.click()

      await expect.poll(() => deployments.runs.length).toBe(1)
      expect(deployments.runs[0].headers()['comfy-loaded-release']).toBe(
        QA_RELEASE_V1
      )
    })
  })
})
