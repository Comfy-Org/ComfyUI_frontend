import { expect } from '@playwright/test'

import type { WorkflowListResponse } from '@comfyorg/ingest-types'

import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const TOTAL = 7
const PAGE_LENGTH = 3

function workflowPage(offset: number): WorkflowListResponse {
  const length = Math.min(PAGE_LENGTH, TOTAL - offset)
  return {
    data: Array.from({ length }, (_, index) => ({
      id: `00000000-0000-4000-8000-00000000000${offset + index}`,
      name: `workflow-${offset + index}`,
      created_at: '2026-09-01T00:00:00Z',
      updated_at: '2026-09-01T00:00:00Z',
      created_by: 'test-user-e2e',
      latest_version: 1,
    })),
    pagination: {
      offset,
      limit: 100,
      total: TOTAL,
      has_more: offset + length < TOTAL,
    },
  }
}

test.describe(
  'Agent workflow list read-ahead',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('requests a later page before the earlier one answers', async ({
      page,
      agentFlagEnabled,
    }) => {
      let releaseSecondPage = () => {}
      const lastPageRequested = new Promise<void>((resolve) => {
        releaseSecondPage = resolve
      })
      await page.route('**/api/workflows?*', async (route) => {
        const offset = Number(
          new URL(route.request().url()).searchParams.get('offset') ?? 0,
        )
        if (offset === 4) releaseSecondPage()
        // Offset 2 answers only once offset 4 is on the wire.
        if (offset === 2) await lastPageRequested
        await route.fulfill(jsonRoute(workflowPage(offset)))
      })
      await bootAgentApp(page, agentFlagEnabled)

      const secondPage = page.waitForResponse((response) =>
        response.url().endsWith('/api/workflows?limit=100&offset=2'),
      )
      await new AgentPanel(page).open()

      expect((await secondPage).ok()).toBe(true)
    })
  },
)
