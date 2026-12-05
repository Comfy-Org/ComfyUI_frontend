import { expect } from '@playwright/test'
import type {
  AgentMessage,
  AgentRunMode,
  AgentThreadListResponse
} from '@comfyorg/ingest-types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import {
  agentTest as test,
  bootAgentApp
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const THREAD_ID = '7a1c2f64-0d0b-4c53-9a2e-2f4d9a0b6c11'
const REPLY =
  '![upscaled.png](/api/view?filename=upscaled.png&subfolder=&type=output)\n\n' +
  '![controlled.png](/api/view?filename=controlled.png&subfolder=&type=output)'

/* The backend pairs the upscale only; a ControlNet result gets no pair. */
const messages: AgentMessage[] = [
  {
    id: 'compare-reply',
    thread_id: THREAD_ID,
    turn_id: 'compare-turn',
    seq: 1,
    role: 'assistant',
    status: 'complete',
    content: {
      text: REPLY,
      tool_calls: [
        {
          id: 'call-1',
          tool_call_id: 'call-1',
          tool_name: 'wait_for_job',
          status: 'success',
          compare_pairs: [
            {
              v: 1,
              kind: 'upscale',
              before: { filename: 'photo.png', subfolder: '', type: 'input' },
              after: {
                node_id: '9',
                filename: 'upscaled.png',
                subfolder: '',
                type: 'output'
              },
              align: 'exact',
              job_id: 'job-1',
              job_started_at: '2026-12-04T10:00:00Z'
            }
          ]
        }
      ]
    }
  }
]

const threads: AgentThreadListResponse = {
  threads: [
    {
      created_at: '2026-12-04T10:00:00Z',
      id: THREAD_ID,
      last_message_at: '2026-12-04T10:00:00Z',
      message_count: messages.length,
      preview: 'Upscale',
      status: 'active',
      title: 'Upscale',
      updated_at: '2026-12-04T10:00:00Z',
      workflow_id: ''
    }
  ],
  pagination: { has_more: false, limit: 100, offset: 0, total: 1 }
}

test.describe.configure({ timeout: 120_000 })

test.describe(
  'Agent reply before/after compare',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.beforeEach(async ({ page, agentFlagEnabled }) => {
      await bootAgentApp(page, agentFlagEnabled)
      const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
      await page.route('**/api/experiment/models', (route) =>
        route.fulfill(jsonRoute([]))
      )
      await page.route('**/api/agent/threads?*', (route) =>
        route.fulfill(jsonRoute(threads))
      )
      await page.route('**/api/agent/run-mode', (route) =>
        route.fulfill(jsonRoute(runMode))
      )
      await page.route(`**/api/agent/threads/${THREAD_ID}/messages`, (route) =>
        route.fulfill(jsonRoute(messages))
      )
      await page.route(/\/api\/view\?filename=/, (route) =>
        route.fulfill({ path: assetPath('test_upload_image.png') })
      )
      await page.addInitScript(({ key, id }) => localStorage.setItem(key, id), {
        key: StorageKeys.agentThread('personal'),
        id: THREAD_ID
      })
      await page.reload()
    })

    test('compares only the paired reply image, also after a reload', async ({
      page
    }) => {
      const panel = await new AgentPanel(page).open()
      const divider = panel.getByRole('slider', {
        name: enMessages.agent.compare.divider.replace('{name}', 'upscaled.png')
      })

      await expect(divider).toHaveAttribute('aria-valuetext', '50%')
      await divider.press('ArrowRight')
      await expect(divider).toHaveAttribute('aria-valuetext', '55%')
      await expect(panel.getByRole('slider')).toHaveCount(1)
      await expect(
        panel.getByRole('img', { name: 'controlled.png' })
      ).toBeVisible()

      await page.reload()
      await new AgentPanel(page).open()
      await expect(divider).toBeVisible()
      await expect(panel.getByRole('slider')).toHaveCount(1)
    })

    test('opens the result alone from the compare tile', async ({ page }) => {
      const panel = await new AgentPanel(page).open()

      await panel
        .getByRole('button', {
          name: enMessages.agent.compare.openResult.replace(
            '{name}',
            'upscaled.png'
          )
        })
        .click()

      await expect(
        page.getByRole('dialog').getByRole('img', { name: 'upscaled.png' })
      ).toBeVisible()
    })
  }
)
