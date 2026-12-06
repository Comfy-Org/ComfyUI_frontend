import type { WorkspaceDeploymentList } from '@comfyorg/ingest-types'

import { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { CustomBuildEditor } from '@e2e/fixtures/components/CustomBuildEditor'
import {
  PLATFORM_ORIGIN,
  PlatformFrameDialog
} from '@e2e/fixtures/components/PlatformFrameDialog'
import { RunOnMenu } from '@e2e/fixtures/components/RunOnMenu'
import { NO_DEPLOYMENTS } from '@e2e/fixtures/data/deploymentListing'
import { mockDeployMedia } from '@e2e/fixtures/deployToComfyApiFixture'
import { DeploymentApiMock } from '@e2e/fixtures/helpers/DeploymentApiMock'
import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'
import { APP_URL, setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'

interface CustomDeploymentOptions {
  buildStepsInEditor: boolean
  listing: WorkspaceDeploymentList
  boots: number
}

interface BootedEditor {
  editor: CustomBuildEditor
  runOn: RunOnMenu
  platform: PlatformFrameDialog
  deployments: DeploymentApiMock
}

export const customDeploymentTest = base.extend<
  CustomDeploymentOptions & BootedEditor & { booted: BootedEditor }
>({
  buildStepsInEditor: [true, { option: true }],
  listing: [NO_DEPLOYMENTS, { option: true }],
  boots: [1, { option: true }],
  booted: async (
    { page, request, buildStepsInEditor, listing, boots },
    use,
    testInfo
  ) => {
    testInfo.setTimeout(Math.max(testInfo.timeout, boots * 60_000))
    const personal = workspace('personal', 'owner')
    const deployments = new DeploymentApiMock(page, listing)
    const platform = new PlatformFrameDialog(
      page,
      new URL(APP_URL).origin,
      personal.id
    )
    await setupCloudApp(page, {
      workspace: personal,
      objectInfo: 'server',
      settings: {
        'Comfy.TutorialCompleted': true,
        'Comfy.DeploymentSwitcher.Seen': true
      },
      features: {
        comfy_platform_base_url: PLATFORM_ORIGIN,
        custom_deployments_editor_enabled: buildStepsInEditor,
        deployment_compatibility_marks_enabled: true,
        deployment_start_enabled: true
      }
    })
    await mockDeployMedia(page)
    await deployments.install()
    await platform.stubEmbedPage()
    if (listing.picked_deployment_id)
      await page.addInitScript(
        ([key, deploymentId]) => {
          if (localStorage.getItem(key) === null)
            localStorage.setItem(key, deploymentId)
        },
        [
          `Comfy.Workspace.DeploymentHint.${personal.id}`,
          listing.picked_deployment_id
        ]
      )
    await page.goto(APP_URL)
    await page.waitForFunction(() => window.app?.isGraphReady === true, null, {
      timeout: 45_000
    })
    await use({
      deployments,
      platform,
      runOn: new RunOnMenu(page, deployments),
      editor: new CustomBuildEditor(new ComfyPage(page, request))
    })
  },
  editor: async ({ booted }, use) => {
    await use(booted.editor)
  },
  runOn: async ({ booted }, use) => {
    await use(booted.runOn)
  },
  platform: async ({ booted }, use) => {
    await use(booted.platform)
  },
  deployments: async ({ booted }, use) => {
    await use(booted.deployments)
  }
})
