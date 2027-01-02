import type {
  BillingCapabilitiesResponse,
  DeploymentCompatibility,
  WorkspaceDeploymentList,
} from '@comfyorg/ingest-types'
import type { Settings } from '@comfyorg/settings-core/types'
import { APP_URL, setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

const PLATFORM_ORIGIN = 'https://platform.e2e.test'

export const MISSING_PACK_WORKFLOW = assetPath(
  'missing/missing_nodes_same_pack.json',
)

export const NO_BUILDS: WorkspaceDeploymentList = {
  builds_visible: true,
  pick_required: false,
  pick_source: 'browser',
  items: [],
}

const CLOUD_LACKS_THE_PACK: DeploymentCompatibility = {
  cloud: {
    missing_node_types: [
      'TEST_MISSING_PACK_NODE_A',
      'TEST_MISSING_PACK_NODE_B',
    ],
  },
  deployments: [],
}

/** Boots the Cloud editor with no Custom Builds, where Cloud lacks the pack in {@link MISSING_PACK_WORKFLOW}. */
export async function bootCloudWithoutBuilds(page: Page) {
  await bootCloudWithBuilds(page, NO_BUILDS, CLOUD_LACKS_THE_PACK)
}

/** Boots the Cloud editor with these Custom Builds and this compatibility answer for {@link MISSING_PACK_WORKFLOW}, plus any extra features and billing capabilities. */
export async function bootCloudWithBuilds(
  page: Page,
  listing: WorkspaceDeploymentList,
  compatibility: DeploymentCompatibility,
  {
    features,
    billingCapabilities,
    settings,
  }: {
    features?: RemoteConfig
    billingCapabilities?: BillingCapabilitiesResponse
    settings?: Partial<Settings>
  } = {},
) {
  await setupCloudApp(page, {
    workspace: workspace('personal', 'owner'),
    features: {
      comfy_platform_base_url: PLATFORM_ORIGIN,
      custom_deployments_editor_enabled: true,
      deployment_compatibility_marks_enabled: true,
      ...features,
    },
    billingCapabilities,
  })
  await page.route('**/api/settings', (route) =>
    route.fulfill(
      jsonRoute({
        'Comfy.DeploymentSwitcher.Seen': true,
        'Comfy.Minimap.Visible': false,
        'Comfy.TutorialCompleted': true,
        ...settings,
      }),
    ),
  )
  await page.route('**/templates/index*.json', (route) =>
    route.fulfill(jsonRoute([])),
  )
  await page.route('**/api/experiment/models', (route) =>
    route.fulfill(jsonRoute([])),
  )
  await page.route('**/api/default_workflow', (route) =>
    route.fulfill(jsonRoute({})),
  )
  await page.route('**/api/internal/cloud_analytics', (route) =>
    route.fulfill(jsonRoute({})),
  )
  await page.route('https://api.comfy.org/**', (route) => route.abort())
  await page.route('**/api/workspaces/*/deployments', (route) =>
    route.fulfill(jsonRoute(listing)),
  )
  await page.route('**/api/workspaces/*/deployments/compatibility', (route) =>
    route.fulfill(jsonRoute(compatibility)),
  )
  await page.route(`${PLATFORM_ORIGIN}/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
  )
  await page.goto(APP_URL)
  await expect(page.getByTestId('deployment-switcher-trigger')).toBeVisible({
    timeout: 45_000,
  })
  await page.waitForFunction(() => window.app?.isGraphReady)
}

export async function openCustomBuildFromRunOn(page: Page) {
  await page.getByTestId('deployment-switcher-trigger').click()
  const [frame] = await Promise.all([
    page.waitForEvent('framenavigated', (candidate) =>
      candidate.url().startsWith(`${PLATFORM_ORIGIN}/embed/custom-deployment?`),
    ),
    page.getByRole('menuitem', { name: 'Create a custom build' }).click(),
  ])
  const iframe = page.getByTestId('platform-frame')
  await expect(iframe).toBeVisible()
  await iframe.evaluate((element, origin) => {
    if (!(element instanceof HTMLIFrameElement)) throw new Error('No frame')
    window.addEventListener('message', function acknowledge(event) {
      if (event.origin !== origin || event.source !== element.contentWindow)
        return
      if (event.data !== 'after-ready') return
      window.removeEventListener('message', acknowledge)
      element.contentWindow?.postMessage('after-ready', origin)
    })
  }, PLATFORM_ORIGIN)
  const workflows = await frame.evaluate(
    (parentOrigin) =>
      new Promise<unknown[]>((resolve) => {
        const received: unknown[] = []
        window.addEventListener(
          'message',
          function receive(event: MessageEvent<unknown>) {
            if (event.source !== window.parent || event.origin !== parentOrigin)
              return
            if (event.data === 'after-ready') {
              window.removeEventListener('message', receive)
              resolve(received)
            } else if (
              typeof event.data === 'object' &&
              event.data !== null &&
              'type' in event.data &&
              event.data.type === 'workflow' &&
              'workflow' in event.data
            ) {
              received.push(event.data.workflow)
            }
          },
        )
        window.parent.postMessage(
          { type: 'ready', signedIn: true, userId: null },
          parentOrigin,
        )
        window.parent.postMessage('after-ready', parentOrigin)
      }),
    new URL(page.url()).origin,
  )
  return { frame, params: new URL(frame.url()).searchParams, workflows }
}
