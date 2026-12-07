import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { AgentMessage } from '@comfyorg/ingest-types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { accountScope } from '@/platform/workflow/persistence/base/accountScope'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

import {
  agentTest as test,
  bootAgentApp
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  LABELED_ASSETS_INTRO,
  LABELED_ASSETS_MESSAGES,
  LABELED_ASSETS_RUN_MODE,
  LABELED_ASSETS_THREADS,
  LABELED_ASSETS_THREAD_ID,
  LABELED_IMAGE_FILENAME,
  LABELED_VIDEO_FILENAME,
  PROSE_IMAGE_FILENAME,
  SINGLE_NEWLINE_ASSETS_MESSAGES,
  SINGLE_NEWLINE_INTRO
} from '@e2e/fixtures/data/agent/agentLabeledAssetPreviews'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'

async function bootLabeledAssetsThread(
  page: Page,
  agentFlagEnabled: boolean,
  messages: AgentMessage[]
) {
  await bootAgentApp(page, agentFlagEnabled, {
    beforeNavigate: async (bootPage) => {
      await mockViewFiles(bootPage, {
        [LABELED_VIDEO_FILENAME]: {
          path: assetPath('plain_video.mp4'),
          contentType: 'video/mp4'
        },
        [LABELED_IMAGE_FILENAME]: {
          path: assetPath('images/picker-widescreen-1280x720.webp'),
          contentType: 'image/webp'
        },
        [PROSE_IMAGE_FILENAME]: {
          path: assetPath('images/picker-widescreen-1280x720.webp'),
          contentType: 'image/webp'
        }
      })
      await bootPage.route('**/api/experiment/models', (route) =>
        route.fulfill(jsonRoute([]))
      )
      await bootPage.route('**/api/agent/threads?*', (route) =>
        route.fulfill(jsonRoute(LABELED_ASSETS_THREADS))
      )
      await bootPage.route('**/api/agent/run-mode', (route) =>
        route.fulfill(jsonRoute(LABELED_ASSETS_RUN_MODE))
      )
      await bootPage.route(
        `**/api/agent/threads/${LABELED_ASSETS_THREAD_ID}/messages`,
        (route) =>
          route.request().method() === 'GET'
            ? route.fulfill(jsonRoute(messages))
            : route.fallback()
      )
      await bootPage.addInitScript(
        ({ key, id }) => localStorage.setItem(key, id),
        {
          key: StorageKeys.agentThread(
            accountScope('test-user-e2e', 'ws-personal')!
          ),
          id: LABELED_ASSETS_THREAD_ID
        }
      )
    }
  })
}

test.describe(
  'Agent labeled asset previews',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('renders labeled video and image lines as inline previews while keeping prose links', async ({
      page,
      agentFlagEnabled
    }) => {
      await bootLabeledAssetsThread(
        page,
        agentFlagEnabled,
        LABELED_ASSETS_MESSAGES
      )
      const agentPanel = new AgentPanel(page)
      const panel = await agentPanel.open()
      const reply = panel.getByTestId('markdown-stream').last()

      await expect(reply.getByText(LABELED_ASSETS_INTRO)).toBeVisible()

      await expect(reply.getByTestId('reply-video-preview')).toBeVisible()
      await expect(reply.getByTestId('reply-video-affordance')).toBeVisible()
      await expect(
        reply.getByRole('button', {
          name: enMessages.agent.openVideo.replace('{name}', 'Video'),
          exact: true
        })
      ).toBeVisible()

      await expect(reply.getByTestId('reply-image-preview')).toBeVisible()
      await expect(
        reply.getByRole('button', { name: 'Image', exact: true })
      ).toBeVisible()

      await expect(
        reply.getByRole('link', { name: new RegExp(LABELED_VIDEO_FILENAME) })
      ).toHaveCount(0)
      await expect(
        reply.getByRole('link', { name: new RegExp(LABELED_IMAGE_FILENAME) })
      ).toHaveCount(0)
      await expect(reply.getByText(/Video:/)).toHaveCount(0)
      await expect(reply.getByText(/Image:/)).toHaveCount(0)

      await expect(
        reply.getByRole('link', { name: new RegExp(PROSE_IMAGE_FILENAME) })
      ).toBeVisible()
    })

    test('splits a single-newline intro above a labeled video while keeping a bare lone image link as prose', async ({
      page,
      agentFlagEnabled
    }) => {
      await bootLabeledAssetsThread(
        page,
        agentFlagEnabled,
        SINGLE_NEWLINE_ASSETS_MESSAGES
      )
      const agentPanel = new AgentPanel(page)
      const panel = await agentPanel.open()
      const reply = panel.getByTestId('markdown-stream').last()

      await expect(reply.getByText(SINGLE_NEWLINE_INTRO)).toBeVisible()
      await expect(reply.getByTestId('reply-video-preview')).toBeVisible()
      await expect(
        reply.getByRole('button', {
          name: enMessages.agent.openVideo.replace('{name}', 'Video'),
          exact: true
        })
      ).toBeVisible()
      await expect(
        reply.getByRole('link', { name: new RegExp(LABELED_VIDEO_FILENAME) })
      ).toHaveCount(0)
      await expect(reply.getByText(/Video:/)).toHaveCount(0)

      await expect(
        reply.getByRole('link', { name: new RegExp(PROSE_IMAGE_FILENAME) })
      ).toBeVisible()
      await expect(reply.getByTestId('reply-image-preview')).toHaveCount(0)
    })
  }
)
