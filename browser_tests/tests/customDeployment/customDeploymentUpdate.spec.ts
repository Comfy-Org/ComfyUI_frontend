import { expect } from '@playwright/test'

import { customDeploymentTest as test } from '@e2e/fixtures/customDeploymentFixture'
import {
  QA_DEPLOYMENT,
  QA_DEPLOYMENT_ON_V2,
  QA_RELEASE_V1,
  QA_RELEASE_V2,
  listingOf
} from '@e2e/fixtures/data/deploymentListing'
import {
  VERSION_UPDATE,
  deploySent,
  deploymentReady
} from '@e2e/fixtures/data/platformFrameMessages'

test.describe('Flow 5: update a deployment', { tag: '@cloud' }, () => {
  test.use({
    listing: listingOf([QA_DEPLOYMENT], QA_DEPLOYMENT.deployment_id)
  })

  test("the pencil on a deployment's row opens its update steps, and Extensions opens its custom nodes step", async ({
    editor,
    runOn,
    platform
  }) => {
    await runOn.open()
    await runOn.row(QA_DEPLOYMENT.deployment_id).hover()
    await expect(
      runOn.pencil(QA_DEPLOYMENT.deployment_id)
    ).toHaveAccessibleName('Update qa-rgthree-test')

    await runOn.pencil(QA_DEPLOYMENT.deployment_id).click()

    await expect(platform.dialog).toBeVisible()
    await expect(platform.frame).toHaveAttribute('title', 'Custom Build')
    await expect(runOn.create).toBeHidden()
    await platform.expectOpenedAt({
      step: 'update',
      deployment: QA_DEPLOYMENT.deployment_id
    })

    await platform.closeButton.click()
    await expect(platform.frame).toHaveCount(0)

    await editor.extensionsButton.click()

    await expect(platform.dialog).toBeVisible()
    await platform.expectOpenedAt({
      step: 'nodes',
      deployment: QA_DEPLOYMENT.deployment_id
    })
  })

  test.describe('in the tab that started the update', () => {
    test.use({ boots: 2 })

    test(
      'tells the tab that started an update when v2 is ready, and Reload lands on v2',
      { tag: '@slow' },
      async ({ editor, runOn, platform, deployments, toast }) => {
        await test.step('Platform reports the update started', async () => {
          await runOn.open()
          await runOn.openUpdate(QA_DEPLOYMENT.deployment_id)
          await platform.post(VERSION_UPDATE)

          await expect(platform.dialog).toBeHidden()
          await expect(
            toast.withText('Building qa-extensions-test')
          ).toBeVisible()
          await expect(runOn.building).toBeVisible()
        })

        const ready = toast.withText(
          'qa-extensions-test now runs v2. Reload to use its nodes.'
        )

        await test.step('v2 becomes ready while the listing still says v1', async () => {
          await platform.post(
            deploySent(VERSION_UPDATE, QA_DEPLOYMENT.deployment_id)
          )
          await platform.post(
            deploymentReady(VERSION_UPDATE, QA_DEPLOYMENT.deployment_id)
          )

          await expect(ready).toBeVisible()
          await expect(
            editor.noticeTitle(
              ready,
              'qa-extensions-test now runs v2. Reload to use its nodes.'
            )
          ).toBeVisible()
          await expect(editor.noticeAction(ready, 'Reload')).toBeVisible()
          await expect(editor.noticeAction(ready, 'Later')).toBeVisible()
          await expect(runOn.building).toHaveCount(0)
        })

        await test.step('Reload lands on v2', async () => {
          deployments.serveListing(
            listingOf([QA_DEPLOYMENT_ON_V2], QA_DEPLOYMENT.deployment_id)
          )
          await editor.noticeAction(ready, 'Reload').click()

          await expect(
            toast.withText('Running on qa-rgthree-test · qa-extensions-test')
          ).toBeVisible({ timeout: 45_000 })
          expect(deployments.picks).toEqual([])
        })

        await test.step('a run goes to v2', async () => {
          await editor.runButton.click()

          await expect.poll(() => deployments.runs.length).toBe(1)
          expect(deployments.runs[0].headers()['comfy-loaded-release']).toBe(
            QA_RELEASE_V2
          )
        })
      }
    )
  })

  test.describe('in a tab that did not start the update', () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.install()
    })

    test('tells another open tab about v2, and Run asks for a reload instead of running on v1', async ({
      editor,
      runOn,
      deployments,
      toast,
      page
    }) => {
      await expect(runOn.buildName).toHaveText('qa-rgthree-test')

      await test.step('a run during the build goes to v1', async () => {
        await editor.runButton.click()

        await expect.poll(() => deployments.runs.length).toBe(1)
        expect(deployments.runs[0].headers()['comfy-loaded-release']).toBe(
          QA_RELEASE_V1
        )
      })

      const news = toast.withText(
        'qa-rgthree-test · qa-extensions-test now runs v2. Reload to use its nodes.'
      )

      await test.step('the next look at the listing finds v2', async () => {
        deployments.serveListing(
          listingOf([QA_DEPLOYMENT_ON_V2], QA_DEPLOYMENT.deployment_id)
        )
        await page.clock.fastForward(30_000)

        await expect(news).toBeVisible()
        await expect(editor.noticeAction(news, 'Reload')).toBeVisible()
        await expect(editor.noticeAction(news, 'Later')).toBeVisible()
      })

      await test.step('Run after Later is refused and asks for a reload', async () => {
        await editor.noticeAction(news, 'Later').click()
        await expect(news).toHaveCount(0)

        deployments.refuseRunsWith(409, {
          error: {
            type: 'RELEASE_CHANGED',
            message: 'The deployment runs another release now.',
            release_id: QA_RELEASE_V2
          },
          node_errors: {}
        })
        await editor.runButton.click()

        await expect.poll(() => deployments.runs.length).toBe(2)
        expect(deployments.runs[1].headers()['comfy-loaded-release']).toBe(
          QA_RELEASE_V1
        )
        const refused = toast.withText(
          'qa-rgthree-test · qa-extensions-test now runs v2. Reload to run on it.'
        )
        await expect(refused).toBeVisible()
        await expect(editor.noticeAction(refused, 'Reload')).toBeVisible()
        expect(deployments.runs).toHaveLength(2)
      })
    })
  })
})
