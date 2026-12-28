import type { Asset, ListAssetsResponse } from '@comfyorg/ingest-types'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  agentTest,
  agentMessageDeltaEvent,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import type { Page, Route } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const test = mergeTests(agentTest, webSocketFixture)

const THUMBNAIL_FAILURE =
  '[Reported error]: agent_model_thumbnail_generation_failure'
const RETRY_WINDOW_MS = 2_500
/* The reply grid shows twelve tiles until "Show more" reveals the rest. */
const COLLAPSED_COUNT = 12

/** Make every new WebGL context request fail until unblockWebgl runs. */
async function blockWebgl(page: Page): Promise<void> {
  await page.evaluate(() => {
    const flags = window as unknown as { __webglBlocked: boolean }
    flags.__webglBlocked = true
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: Parameters<HTMLCanvasElement['getContext']>
    ) {
      if (flags.__webglBlocked && /webgl/.test(args[0])) return null
      return Reflect.apply(original, this, args)
    } as HTMLCanvasElement['getContext']
  })
}

async function unblockWebgl(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __webglBlocked: boolean }).__webglBlocked = false
  })
}

/** No model has a stored preview, so every tile must render offscreen. */
async function mockModelsWithoutPreviews(page: Page): Promise<void> {
  await page.route('**/api/assets**', (route: Route) => {
    const url = new URL(route.request().url())
    const name =
      url.searchParams.get('hash') ?? url.searchParams.get('name_contains')
    const asset = (assetName: string): Asset => ({
      id: `asset-${assetName}`,
      name: assetName,
      hash: assetName,
      can_modify: true,
      preview_id: null,
      created_at: '2026-12-26T00:00:00Z',
      updated_at: '2026-12-26T00:00:00Z',
    })
    if (route.request().method() !== 'GET') {
      return route.fulfill(jsonRoute(asset('preview.png')))
    }
    const assets: Asset[] = name ? [asset(name)] : []
    const response = {
      assets,
      total: assets.length,
      has_more: false,
    } satisfies ListAssetsResponse
    return route.fulfill(jsonRoute(response))
  })
  await page.route(
    (url) =>
      url.pathname.endsWith('/api/view') &&
      url.searchParams.get('filename')?.endsWith('.glb') === true,
    (route) => route.fulfill({ path: assetPath('animated_triangle.glb') }),
  )
}

function modelReply(names: string[]): string {
  return `Here are your models.\n\n${names
    .map((name) => `- ![${name}](/api/view?filename=${name}.glb)`)
    .join('\n')}`
}

test.describe(
  'Agent 3D reply when WebGL is unavailable',
  { tag: '@cloud' },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('keeps tiles usable, reports once per outage and renders after WebGL returns', async ({
      acceptedTurns,
      agentPanel,
      page,
      getWebSocket,
      getAgentSocket,
    }) => {
      test.info().annotations.push({
        type: 'issue',
        description: 'https://linear.app/comfyorg/issue/FRONT-5477',
      })
      const reports: string[] = []
      page.on('console', (message) => {
        if (message.text().startsWith(THUMBNAIL_FAILURE)) {
          reports.push(message.text())
        }
      })
      await page.clock.install()
      await mockModelsWithoutPreviews(page)
      const failing = Array.from(
        { length: COLLAPSED_COUNT },
        (_, index) => `mesh-${index}`,
      )
      const later = `mesh-${COLLAPSED_COUNT}`

      await test.step('a reply with thirteen models arrives while WebGL fails', async () => {
        await blockWebgl(page)
        await agentPanel.open()
        await agentPanel.sendMessage('show me the meshes')
        await agentPanel.expectUserMessages(['show me the meshes'])
        const ws = await getWebSocket()
        ws.send(
          JSON.stringify({ type: 'feature_flags', data: { assets: true } }),
        )
        const socket = await getAgentSocket()
        pushAgentEvent(
          socket,
          agentMessageDeltaEvent(modelReply([...failing, later])),
        )
        pushAgentEvent(socket, MESSAGE_DONE_EVENT)
        await expect(
          agentPanel.root.getByText('Here are your models.'),
        ).toBeVisible()
        await expect.poll(() => reports.length).toBeGreaterThan(0)
      })

      await test.step('every retry runs out without flooding error reports', async () => {
        // Each tile tries three times, two seconds apart.
        await page.clock.fastForward(RETRY_WINDOW_MS)
        await page.clock.fastForward(RETRY_WINDOW_MS)
        await page.clock.fastForward(RETRY_WINDOW_MS)
        await expect(agentPanel.replyAssetTiles).toHaveCount(failing.length)
        await expect(
          agentPanel.replyAssetTiles.and(page.locator(':enabled')),
        ).toHaveCount(failing.length)
        await expect(
          agentPanel.replyAssetTiles.locator('[class*="lucide--box"]'),
        ).toHaveCount(failing.length)
        await expect(agentPanel.replyAssetThumbnails).toHaveCount(0)
        expect.soft(reports).toHaveLength(1)
      })

      await test.step('the next queued model renders once WebGL returns', async () => {
        await unblockWebgl(page)
        await agentPanel.root
          .getByRole('button', { name: enMessages.agent.showMore })
          .click()
        await expect(
          agentPanel.root.getByRole('img', { name: later, exact: true }),
        ).toBeVisible({ timeout: 20_000 })
        expect(reports).toHaveLength(1)
      })

      await test.step('a new outage after recovery is reported again', async () => {
        // Let the drained queue release the shared renderer first.
        await page.clock.fastForward(RETRY_WINDOW_MS)
        await blockWebgl(page)
        await agentPanel.sendMessage('one more mesh')
        await agentPanel.expectUserMessages([
          'show me the meshes',
          'one more mesh',
        ])
        await expect.poll(() => acceptedTurns.length).toBe(2)
        const { thread_id, message_id } = acceptedTurns[1]
        const socket = await getAgentSocket()
        pushAgentEvent(socket, {
          type: 'agent_message_delta',
          data: { thread_id, message_id, delta: modelReply(['outage-two']) },
        })
        pushAgentEvent(socket, {
          type: 'agent_message_done',
          data: { thread_id, message_id, usage: null },
        })
        await expect(
          agentPanel.root.getByText('Here are your models.'),
        ).toHaveCount(2)
        await expect.poll(() => reports.length).toBe(2)
        await page.clock.fastForward(RETRY_WINDOW_MS)
        await page.clock.fastForward(RETRY_WINDOW_MS)
        await page.clock.fastForward(RETRY_WINDOW_MS)
        expect(reports).toHaveLength(2)
      })
    })
  },
)
