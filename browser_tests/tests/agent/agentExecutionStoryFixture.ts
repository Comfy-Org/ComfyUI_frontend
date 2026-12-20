import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { AgentCancelAccepted } from '@comfyorg/ingest-types'

import type { JobDetail } from '@comfyorg/api-client/jobs/jobTypes'

import { agentTest } from '@e2e/fixtures/agentPanelFixture'
import type { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { AgentExecutionHelper } from '@e2e/fixtures/helpers/AgentExecutionHelper'
import { AssetsHelper } from '@e2e/fixtures/helpers/AssetsHelper'
import { AgentMultiAutogrowRealignHarness } from '@e2e/fixtures/helpers/AgentMultiAutogrowRealignHarness'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import {
  MESSAGE_ID,
  THREAD_ID,
  WORKFLOW_ID,
} from '@e2e/fixtures/data/agent/agentCrdtMultiAutogrowRealignFixture'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

const JOB_CANCEL_ROUTE_PATTERN =
  /\/api\/(?:interrupt|jobs\/(?:[^/]+\/)?cancel)$/

class AgentExecutionStoryHelper extends AgentExecutionHelper {
  private readonly jobCancels: string[] = []
  private readonly storyPage: Page
  private readonly storyAssets: AssetsHelper

  constructor(page: Page, hostSocket: AgentFollowerHostSocket) {
    super(page, hostSocket)
    this.storyPage = page
    this.storyAssets = new AssetsHelper(page)
  }

  override async install(): Promise<void> {
    await super.install()
    await this.storyPage.route(JOB_CANCEL_ROUTE_PATTERN, (route) => {
      this.jobCancels.push(new URL(route.request().url()).pathname)
      return route.fulfill({ status: 200, body: '' })
    })
  }

  jobCancelRequests(): readonly string[] {
    return this.jobCancels
  }

  async mockJobDetail(jobId: string, detail: JobDetail): Promise<void> {
    await this.storyAssets.mockJobDetail(jobId, detail)
  }
}

interface AgentExecutionStoryRig {
  harness: AgentMultiAutogrowRealignHarness
  execution: AgentExecutionStoryHelper
}

export const agentExecutionStoryTest = agentTest.extend<{
  rig: AgentExecutionStoryRig
}>({
  rig: async ({ page }, use) => {
    const harness = new AgentMultiAutogrowRealignHarness(page)
    await harness.setUp({ settings: { 'Comfy.Queue.QPOV2': false } })
    const execution = new AgentExecutionStoryHelper(page, harness.hostSocket)
    await execution.install()
    const accepted: AgentCancelAccepted = { status: 'cancelling' }
    await page.route('**/api/agent/threads/*/messages/*/cancel', (route) =>
      route.fulfill({ ...jsonRoute(accepted), status: 202 }),
    )
    await harness.targetActiveWorkflow()
    await use({ harness, execution })
  },
})

export async function startStoryTurn(
  harness: AgentMultiAutogrowRealignHarness,
  text: string,
): Promise<void> {
  await harness.agentPanel.composer.fill(text)
  await harness.panel
    .getByRole('button', { name: enMessages.agent.send })
    .click()
  await expect(
    harness.panel.getByText(enMessages.agent.thinking).first(),
  ).toBeVisible()
  await harness.hostSocket.waitForSubscribe()
  await expect(harness.targetNode).toBeVisible()
}

export async function settleStoryTurn(
  harness: AgentMultiAutogrowRealignHarness,
): Promise<void> {
  harness.hostSocket.send({
    type: 'agent_message_done',
    data: { message_id: MESSAGE_ID, thread_id: THREAD_ID },
  })
  await expect(
    harness.panel.getByRole('button', { name: enMessages.agent.stop }),
  ).toHaveCount(0)
}

export function runToolCallFrame(
  status: 'running' | 'success',
  jobId?: string,
) {
  return {
    type: 'agent_tool_call' as const,
    data: {
      tool_call_id: 'call-run',
      tool_name: 'run',
      status,
      ...(status === 'success' && { duration_ms: 1200 }),
      ...(status === 'success' &&
        jobId && { job_id: jobId, job_workflow_id: WORKFLOW_ID }),
      message_id: MESSAGE_ID,
      thread_id: THREAD_ID,
    },
  }
}
