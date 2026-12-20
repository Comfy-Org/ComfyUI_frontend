import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'

import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'

const MISSING_OUTPUT = 'ComfyUI_missing_00001_.png'
const MISSING_OUTPUT_URI = `/api/view?filename=${MISSING_OUTPUT}&type=output`

async function dropAssetPayload(
  page: Page,
  panel: AgentPanel,
  data: Record<string, string>,
): Promise<void> {
  await panel.root.dispatchEvent('drop', {
    dataTransfer: await page.evaluateHandle((entries) => {
      const dataTransfer = new DataTransfer()
      for (const [type, value] of Object.entries(entries))
        dataTransfer.setData(type, value)
      return dataTransfer
    }, data),
  })
}

test.describe('Agent composer asset drop failures', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page, agentFlagEnabled }) => {
    await bootAgentApp(page, agentFlagEnabled)
  })

  // https://linear.app/comfyorg/issue/FRONT-5173
  test('shows the upload limit for an oversized library drop', async ({
    page,
    toast,
  }) => {
    const panel = new AgentPanel(page)
    await panel.open()
    await page.evaluate(() => {
      window.app!.api.serverFeatureFlags.value = {
        ...window.app!.api.serverFeatureFlags.value,
        max_upload_size: 1024 * 1024,
      }
    })
    await page.route('**/api/view?filename=large.png', (route) =>
      route.fulfill({
        contentType: 'image/png',
        body: Buffer.alloc(1024 * 1024 + 1),
      }),
    )
    await dropAssetPayload(page, panel, {
      [MIME_ASSET_INFO]: JSON.stringify({
        filename: 'large.png',
        type: 'input',
        subfolder: '',
      }),
      'text/uri-list': '/api/view?filename=large.png',
    })
    await expect(toast.withText('large.png is larger than 1 MB')).toBeVisible()
    await expect(panel.attachmentChips).toHaveCount(0)
  })

  test('rejects an unavailable source but still displays a stored library reference', async ({
    page,
    toast,
  }) => {
    const panel = new AgentPanel(page)
    await panel.open()
    const unavailable = 'https://unavailable.example/image.png'
    const requests: string[] = []
    await page.route(unavailable, (route) => {
      requests.push(route.request().url())
      return route.abort()
    })
    const card = { filename: 'image.png', type: 'input', subfolder: '' }
    await dropAssetPayload(page, panel, {
      [MIME_ASSET_INFO]: JSON.stringify(card),
      'text/uri-list': unavailable,
    })
    await expect(
      toast.withText(enMessages.agent.assetNotAttachable),
    ).toBeVisible()
    await expect(panel.attachmentChips).toHaveCount(0)

    await dropAssetPayload(page, panel, {
      [MIME_ASSET_INFO]: JSON.stringify({
        ...card,
        attachment_ref: 'stored.png',
        media_kind: 'image',
        preview_url: unavailable,
        media_url: unavailable,
      }),
    })
    const chip = panel.attachmentChip(card.filename)
    await expect(chip).toBeVisible()
    await expect(
      chip.locator('[src="https://unavailable.example/image.png"]'),
    ).toHaveCount(0)
    expect(requests).toEqual([])
  })

  test('explains what can be attached when the dropped asset payload is unreadable', async ({
    page,
    toast,
  }) => {
    const panel = new AgentPanel(page)
    await panel.open()

    await dropAssetPayload(page, panel, { [MIME_ASSET_INFO]: '{not json' })

    await expect(
      toast.withText(enMessages.agent.assetNotAttachable),
    ).toHaveCount(1)
    await expect(panel.attachmentChips).toHaveCount(0)
  })

  test('reports a dropped output that cannot be retrieved and stages nothing', async ({
    page,
    toast,
  }) => {
    await page.route(
      (url) => url.searchParams.get('filename') === MISSING_OUTPUT,
      (route) => route.fulfill({ status: 404, body: 'not found' }),
    )
    const panel = new AgentPanel(page)
    await panel.open()

    await dropAssetPayload(page, panel, {
      [MIME_ASSET_INFO]: JSON.stringify({
        filename: MISSING_OUTPUT,
        subfolder: '',
        type: 'output',
      }),
      'text/uri-list': MISSING_OUTPUT_URI,
    })

    await expect(
      toast.withText(
        enMessages.agent.assetFetchFailed.replace('{name}', MISSING_OUTPUT),
      ),
    ).toHaveCount(1)
    await expect(panel.attachmentChips).toHaveCount(0)
  })
})
