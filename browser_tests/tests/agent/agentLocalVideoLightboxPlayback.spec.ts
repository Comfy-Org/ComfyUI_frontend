import type { Page, WebSocketRoute } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import type { ListMembersResponse } from '@comfyorg/ingest-types'

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { webSocketFixture } from '@e2e/fixtures/ws'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import {
  agentMessageDeltaEvent,
  agentTest
} from '@e2e/tests/agent/agentPanelMocks'

// A signed-in Local user (`@auth`) loads workspace members once the panel opens.
const test = mergeTests(agentTest, webSocketFixture).extend({
  page: async ({ page }, use) => {
    await page.route('**/api/workspace/members**', (route) =>
      route.fulfill(
        jsonRoute({
          members: [],
          pagination: { offset: 0, limit: 50, total: 0, has_more: false }
        } satisfies ListMembersResponse)
      )
    )
    await use(page)
  }
})

const CLIP = 'agent_clip.mp4'
const SUBFOLDER = 'agent_clips'
const TYPE = 'temp'
const CLIP_VIEW_URL = `/api/view?filename=${CLIP}&subfolder=${SUBFOLDER}&type=${TYPE}`

function pushEvent(ws: WebSocketRoute, event: AgentWsEvent): void {
  ws.send(JSON.stringify(event))
}

/** Serves the synthetic clip from `/view`, as ComfyUI does for a saved file. */
async function serveClipFromView(page: Page): Promise<void> {
  await page.route('**/api/view?**', (route) => {
    const params = new URL(route.request().url()).searchParams
    if (params.get('filename') !== CLIP) return route.fallback()
    return route.fulfill({
      path: assetPath('plain_video.mp4'),
      contentType: 'video/mp4'
    })
  })
}

/**
 * Stands in for Video Helper Suite's `/viewvideo`, which resolves a file from
 * `filename`, `subfolder` and `type` and answers 404 when they do not name it.
 * Returns the query of every request so the test can show what was asked for.
 */
async function serveVhsPreview(
  page: Page,
  behaviour: 'resolves-files' | 'ffmpeg-missing'
): Promise<URLSearchParams[]> {
  const requests: URLSearchParams[] = []
  await page.route('**/api/viewvideo?**', (route) => {
    const params = new URL(route.request().url()).searchParams
    requests.push(params)
    if (behaviour === 'ffmpeg-missing') return route.fulfill({ status: 500 })
    const names =
      params.get('filename') === CLIP &&
      params.get('subfolder') === SUBFOLDER &&
      params.get('type') === TYPE
    return names
      ? route.fulfill({
          path: assetPath('plain_video.mp4'),
          contentType: 'video/mp4'
        })
      : route.fulfill({ status: 404 })
  })
  return requests
}

test.describe(
  'A Local Agent video opened in the lightbox plays with VHS advanced previews on',
  {
    tag: ['@agent', '@ui', '@auth'],
    annotation: {
      type: 'pr',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/24719'
    }
  },
  () => {
    for (const behaviour of ['resolves-files', 'ffmpeg-missing'] as const) {
      test(`plays a clip saved in a subfolder when /viewvideo ${behaviour === 'resolves-files' ? 'resolves the file' : 'cannot transcode'}`, async ({
        agentPanel,
        comfyPage,
        getAgentSocket,
        postedMessages
      }) => {
        const page = comfyPage.page
        await serveClipFromView(page)
        const vhsRequests = await serveVhsPreview(page, behaviour)

        await test.step('Video Helper Suite advanced previews are on', async () => {
          await page.evaluate(() =>
            window.app!.registerExtension({ name: 'VideoHelperSuite.Core' })
          )
          await comfyPage.settings.setSetting('VHS.AdvancedPreviews', 'Always')
        })

        await test.step('The Agent replies with a clip from a temp subfolder', async () => {
          await page.mouse.move(0, 0)
          await agentPanel.open()
          await agentPanel.sendMessage('Make a short clip')
          await expect.poll(() => postedMessages.length).toBe(1)
          pushEvent(
            await getAgentSocket(),
            agentMessageDeltaEvent(`[${CLIP}](${CLIP_VIEW_URL})`)
          )
        })

        const lightboxVideo = comfyPage.mediaLightbox.root.locator('video')

        await test.step('Opening the clip shows a playable video', async () => {
          await agentPanel.root
            .getByRole('button', {
              name: enMessages.agent.openVideo.replace('{name}', CLIP),
              exact: true
            })
            .click()
          await expect(lightboxVideo).toBeVisible()
          await expect
            .poll(
              () =>
                lightboxVideo.evaluate(
                  (video: HTMLVideoElement) =>
                    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
                ),
              { message: 'the lightbox video loads its source' }
            )
            .toBe(true)
        })

        await test.step('Playback advances past 0:00', async () => {
          await lightboxVideo.evaluate((video: HTMLVideoElement) =>
            video.play()
          )
          await expect
            .poll(() =>
              lightboxVideo.evaluate(
                (video: HTMLVideoElement) => video.currentTime
              )
            )
            .toBeGreaterThan(0)
        })

        await test.step('The VHS preview was asked for the file the Agent named', async () => {
          expect(vhsRequests.length).toBeGreaterThan(0)
          for (const params of vhsRequests) {
            expect(params.get('subfolder')).toBe(SUBFOLDER)
            expect(params.get('type')).toBe(TYPE)
          }
        })
      })
    }
  }
)
