import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'

import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  agentTest as test,
  bootAgentApp
} from '@e2e/fixtures/agentPanelFixture'

const MISSING_OUTPUT = 'ComfyUI_missing_00001_.png'
const MISSING_OUTPUT_URI = `/api/view?filename=${MISSING_OUTPUT}&type=output`

async function dropAssetPayload(
  page: Page,
  panel: AgentPanel,
  data: Record<string, string>
): Promise<void> {
  await panel.root.dispatchEvent('drop', {
    dataTransfer: await page.evaluateHandle((entries) => {
      const dataTransfer = new DataTransfer()
      for (const [type, value] of Object.entries(entries))
        dataTransfer.setData(type, value)
      return dataTransfer
    }, data)
  })
}

test.describe('Agent composer asset drop failures', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page, agentFlagEnabled }) => {
    await bootAgentApp(page, agentFlagEnabled)
  })

  test('explains what can be attached when the dropped asset payload is unreadable', async ({
    page,
    toast
  }) => {
    const panel = new AgentPanel(page)
    await panel.open()

    await dropAssetPayload(page, panel, { [MIME_ASSET_INFO]: '{not json' })

    await expect(
      toast.withText(enMessages.agent.assetNotAttachable)
    ).toHaveCount(1)
    await expect(panel.attachmentChips).toHaveCount(0)
  })

  test('reports a dropped output that cannot be retrieved and stages nothing', async ({
    page,
    toast
  }) => {
    await page.route(
      (url) => url.searchParams.get('filename') === MISSING_OUTPUT,
      (route) => route.fulfill({ status: 404, body: 'not found' })
    )
    const panel = new AgentPanel(page)
    await panel.open()

    await dropAssetPayload(page, panel, {
      [MIME_ASSET_INFO]: JSON.stringify({
        filename: MISSING_OUTPUT,
        subfolder: '',
        type: 'output'
      }),
      'text/uri-list': MISSING_OUTPUT_URI
    })

    await expect(
      toast.withText(
        enMessages.agent.assetFetchFailed.replace('{name}', MISSING_OUTPUT)
      )
    ).toHaveCount(1)
    await expect(panel.attachmentChips).toHaveCount(0)
  })
})
