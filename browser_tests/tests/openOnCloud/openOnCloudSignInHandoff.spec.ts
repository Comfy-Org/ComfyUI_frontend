import { gzipSync } from 'node:zlib'

import type { Page } from '@playwright/test'

import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import type { DesktopWorkflowHandoff } from '@/platform/openOnCloud/desktopWorkflowHandoff'
import type { operations } from '@/types/comfyRegistryTypes'

import handedOverWorkflow from '@e2e/assets/nodes/note_nodes.json' with { type: 'json' }
import {
  cloudAppExpect as expect,
  cloudAppFixture as test,
} from '@e2e/fixtures/cloudAppFixture'
import {
  CLOUD_SELF_EMAIL,
  CloudAuthHelper,
} from '@e2e/fixtures/helpers/CloudAuthHelper'
import {
  mockCloudBoot,
  preselectCloudUser,
} from '@e2e/fixtures/utils/cloudBootMocks'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
const OPENER_PATH = '/__e2e_local_opener'
const NONCE = '00000000-0000-4000-8000-000000000001'
const FILENAME = 'handed-over.json'
const WEB_APP_FILENAME = 'Remove Background - 2026-12-08 18.13'

type CreateCustomerResponse =
  operations['createCustomer']['responses']['201']['content']['application/json']

async function openLocalOpener(page: Page): Promise<void> {
  await page.route(`**${OPENER_PATH}`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto(`${APP_URL}${OPENER_PATH}`)
  await page.evaluate(
    ({ nonce, filename, workflow }) => {
      window.addEventListener('message', (event) => {
        const data: unknown = event.data
        if (
          typeof data !== 'object' ||
          data === null ||
          !('nonce' in data) ||
          data.nonce !== nonce ||
          !event.source
        )
          return
        ;(event.source as Window).postMessage(
          { type: 'comfy-local-handoff:workflow', nonce, filename, workflow },
          '*',
        )
      })
    },
    { nonce: NONCE, filename: FILENAME, workflow: handedOverWorkflow },
  )
}

async function mockSignedOutCloud(
  cloudTab: Page,
  objectInfo?: 'server',
): Promise<void> {
  await mockCloudBoot(cloudTab, {
    features: { open_on_cloud_enabled: true },
    objectInfo,
  })
  await preselectCloudUser(cloudTab)
  await cloudTab.route('**/customers', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({
      status: 201,
      json: { id: 'test-customer-e2e' } satisfies CreateCustomerResponse,
    })
  })
  await new CloudAuthHelper(cloudTab).mockLiveEmailSignIn()
}

async function signIn(cloudTab: Page): Promise<void> {
  await expect(
    cloudTab.getByRole('heading', { name: 'Log in to your account' }),
  ).toBeVisible()
  await cloudTab.getByRole('button', { name: 'Use email instead' }).click()
  await cloudTab.locator('#cloud-sign-in-email').fill(CLOUD_SELF_EMAIL)
  await cloudTab
    .locator('#cloud-sign-in-password')
    .fill('correct-horse-battery-staple')
  await cloudTab.locator('#cloud-sign-in-password').blur()
  await cloudTab.getByRole('button', { name: 'Sign in' }).click()
}

function webAppHandoffUrl(prompt: Record<string, unknown>): string {
  const handoff = {
    filename: WEB_APP_FILENAME,
    workflow: prompt,
    expiresAt: Date.now() + 10 * 60_000,
  } satisfies DesktopWorkflowHandoff
  const url = new URL(APP_URL)
  url.searchParams.set('from_local', NONCE)
  url.hash = `desktop_workflow=${gzipSync(JSON.stringify(handoff)).toString('base64')}`
  return url.href
}

async function openSignedOutCloudTab(opener: Page): Promise<Page> {
  const [cloudTab] = await Promise.all([
    opener.waitForEvent('popup'),
    opener.evaluate(() => {
      window.open('about:blank', 'comfy-cloud')
    }),
  ])
  await mockSignedOutCloud(cloudTab)
  await opener.evaluate((nonce) => {
    window.open(`/?from_local=${nonce}`, 'comfy-cloud')
  }, NONCE)
  return cloudTab
}

test.describe(
  'Open on Cloud handoff through sign-in',
  { tag: '@cloud' },
  () => {
    test('opens the handed-over workflow, uncovered, after a fresh account signs in', async ({
      page,
    }) => {
      await openLocalOpener(page)
      const cloudTab = await openSignedOutCloudTab(page)

      await signIn(cloudTab)

      await expect(
        cloudTab.getByTestId('toast').filter({
          visible: true,
          hasText: 'Opened from ComfyUI on your computer',
        }),
      ).toBeVisible()
      await expect
        .poll(() =>
          cloudTab.evaluate(() =>
            window.app?.graph.nodes.map((node) => node.type).toSorted(),
          ),
        )
        .toEqual(['MarkdownNote', 'Note'])
      await expect(cloudTab.getByRole('dialog')).toHaveCount(0)
      await expect
        .poll(() => new URL(cloudTab.url()).searchParams.has('from_local'))
        .toBe(false)
    })

    test('opens an API-format run in a new workflow when its name matches a saved workflow', async ({
      page,
      toast,
    }) => {
      await mockSignedOutCloud(page, 'server')
      const savedWorkflow = {
        path: `${WEB_APP_FILENAME}.json`,
        modified: Date.now(),
        size: JSON.stringify(handedOverWorkflow).length,
      } satisfies UserDataFullInfo
      await page.route('**/api/userdata?*', (route) => {
        const dir = new URL(route.request().url()).searchParams.get('dir')
        if (dir !== 'workflows') return route.fallback()
        return route.fulfill({ json: [savedWorkflow] })
      })
      await page.route(
        `**/api/userdata/${encodeURIComponent(`workflows/${savedWorkflow.path}`)}`,
        (route) => route.fulfill({ json: handedOverWorkflow }),
      )
      await page.goto(
        webAppHandoffUrl({
          '1': {
            class_type: 'EmptyLatentImage',
            inputs: { width: 512, height: 512, batch_size: 1 },
          },
          '2': {
            class_type: 'LatentUpscaleBy',
            inputs: {
              samples: ['1', 0],
              upscale_method: 'nearest-exact',
              scale_by: 1.5,
            },
          },
        }),
      )

      await signIn(page)

      await expect
        .poll(() =>
          page.evaluate(() =>
            window.app?.graph.nodes.map((node) => node.type).toSorted(),
          ),
        )
        .toEqual(['EmptyLatentImage', 'LatentUpscaleBy'])
      await expect
        .poll(() =>
          page.evaluate(() => {
            const upscale = window.app?.graph.nodes.find(
              (node) => node.type === 'LatentUpscaleBy',
            )
            return upscale?.getInputNode(0)?.type
          }),
        )
        .toBe('EmptyLatentImage')
      await expect(page.getByRole('tab', { selected: true })).toContainText(
        `${WEB_APP_FILENAME} (2)`,
      )
      await expect(toast.withText("Couldn't open the workflow")).toHaveCount(0)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect
        .poll(() => new URL(page.url()).searchParams.has('from_local'))
        .toBe(false)
    })
  },
)
